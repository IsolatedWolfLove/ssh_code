package sftp

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path"
	"regexp"
	"strings"
	"unicode/utf8"
)

// DefaultSearchResultLimit mirrors DEFAULT_SEARCH_RESULT_LIMIT in
// ssh-session.ts.
const DefaultSearchResultLimit = 200

// SearchInput mirrors contracts.ts's SearchRemoteFilesInput.
type SearchInput struct {
	OperationID   string `json:"operationId,omitempty"`
	RootPath      string `json:"rootPath"`
	Query         string `json:"query"`
	CaseSensitive bool   `json:"caseSensitive"`
	// MaxResults <= 0 means "unset"; callers get DefaultSearchResultLimit.
	MaxResults int `json:"maxResults"`
}

// SearchMatch mirrors contracts.ts's SearchRemoteMatch.
type SearchMatch struct {
	Path    string `json:"path"`
	Line    int    `json:"line"`
	Column  int    `json:"column"`
	Preview string `json:"preview"`
}

// SearchResult mirrors contracts.ts's SearchRemoteFilesResult.
type SearchResult struct {
	Query     string        `json:"query"`
	Matches   []SearchMatch `json:"matches"`
	Truncated bool          `json:"truncated"`
}

// RunSearch streams rg output. Returning early from consume closes the SSH channel.
type RunSearch func(command string, consume func(io.Reader) error) (stderr string, exitCode int, err error)

// fallbackError signals that ripgrep is unavailable/unusable on the remote
// host and the caller should retry with SearchByScanning. Mirrors
// createSearchFallbackError/isSearchFallbackError's {code: 'SEARCH_FALLBACK'}
// marker in ssh-session.ts. Kept unexported with a constructor + predicate,
// matching this package's existing canceledError/IsCanceled convention in
// transfer.go.
type fallbackError struct{ msg string }

func (e *fallbackError) Error() string { return e.msg }

func newFallbackError(format string, args ...interface{}) error {
	return &fallbackError{msg: fmt.Sprintf(format, args...)}
}

// IsFallbackError reports whether err signals "ripgrep isn't usable here,
// fall back to scanning" rather than a hard failure.
func IsFallbackError(err error) bool {
	_, ok := err.(*fallbackError)
	return ok
}

// SearchInFiles mirrors searchInFiles in ssh-session.ts: trims/validates
// input, tries ripgrep first, and falls back to a pure-SFTP scan when
// ripgrep is unavailable. Any other ripgrep failure is a hard error.
func SearchInFiles(ctx context.Context, client FileSystem, exec RunSearch, input SearchInput) (SearchResult, error) {
	if ctx.Err() != nil {
		return SearchResult{}, ctx.Err()
	}
	query := strings.TrimSpace(input.Query)
	if query == "" {
		return SearchResult{Query: query, Matches: []SearchMatch{}, Truncated: false}, nil
	}

	rootPath := strings.TrimSpace(input.RootPath)
	if rootPath == "" {
		rootPath = "/"
	}

	normalized := SearchInput{
		RootPath:      rootPath,
		Query:         query,
		CaseSensitive: input.CaseSensitive,
		MaxResults:    input.MaxResults,
	}

	result, err := searchWithRipgrep(exec, normalized)
	if ctx.Err() != nil {
		return SearchResult{}, ctx.Err()
	}
	if err == nil {
		return result, nil
	}
	if !IsFallbackError(err) {
		return SearchResult{}, fmt.Errorf("unable to search in %s: %w", rootPath, err)
	}

	return scanWorkspace(ctx, client, normalized)
}

// --- ripgrep path -----------------------------------------------------------

// rgSubmatch mirrors one entry of a ripgrep --json match's data.submatches.
type rgSubmatch struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// rgMatchPayload mirrors the subset of ripgrep --json's per-line payload
// shape that searchInFilesWithRipgrep reads (data.path.text,
// data.lines.text, data.line_number, data.submatches).
type rgMatchPayload struct {
	Type string `json:"type"`
	Data struct {
		Path struct {
			Text string `json:"text"`
		} `json:"path"`
		Lines struct {
			Text string `json:"text"`
		} `json:"lines"`
		LineNumber int          `json:"line_number"`
		Submatches []rgSubmatch `json:"submatches"`
	} `json:"data"`
}

// rgUnavailablePattern mirrors the /command not found|not found|unknown
// option|unrecognized flag|invalid option/i test in
// searchInFilesWithRipgrep's close handler.
var rgUnavailablePattern = regexp.MustCompile(`(?i)command not found|not found|unknown option|unrecognized flag|invalid option`)

// SearchWithRipgrep runs `rg --json` on the remote host via exec and parses
// its JSON-lines output into a SearchResult. Mirrors
// searchInFilesWithRipgrep. Returns a fallback error (see IsFallbackError)
// when ripgrep is unavailable/unusable on the remote host (exit 127, a
// command-not-found-shaped stderr, or output that isn't valid JSON); any
// other failure is a hard error.
func searchWithRipgrep(exec RunSearch, input SearchInput) (SearchResult, error) {
	maxResults := input.MaxResults
	if maxResults <= 0 {
		maxResults = DefaultSearchResultLimit
	}

	command := buildRipgrepSearchCommand(input)
	matches := []SearchMatch{}
	truncated := false
	stderr, exitCode, err := exec(command, func(reader io.Reader) error {
		scanner := bufio.NewScanner(reader)
		scanner.Buffer(make([]byte, 64<<10), 2<<20)
		for scanner.Scan() {
			rawLine := scanner.Text()
			line := strings.TrimSpace(rawLine)
			if line == "" {
				continue
			}

			var payload rgMatchPayload
			if jsonErr := json.Unmarshal([]byte(line), &payload); jsonErr != nil {
				return newFallbackError("Remote ripgrep does not support JSON output")
			}
			if payload.Type != "match" {
				continue
			}

			relativePath := payload.Data.Path.Text
			if relativePath == "" {
				continue
			}
			remotePath := relativePath
			if !strings.HasPrefix(relativePath, "/") {
				remotePath = path.Join(input.RootPath, relativePath)
			}

			lineText := strings.TrimRight(payload.Data.Lines.Text, "\r\n")
			lineNumber := payload.Data.LineNumber
			if lineNumber == 0 {
				lineNumber = 1
			}

			submatches := payload.Data.Submatches
			if len(submatches) == 0 {
				submatches = []rgSubmatch{{Start: 0, End: len(input.Query)}}
			}

			for _, sub := range submatches {
				matchLength := sub.End - sub.Start
				if matchLength < 1 {
					matchLength = 1
				}
				matches = append(matches, SearchMatch{
					Path:    remotePath,
					Line:    lineNumber,
					Column:  editorColumn(lineText, sub.Start),
					Preview: buildSearchPreview(lineText, sub.Start, matchLength),
				})

				if len(matches) >= maxResults {
					truncated = true
					break
				}
			}
			if truncated {
				return errEnoughMatches
			}
		}
		return scanner.Err()
	})
	if err != nil && !errors.Is(err, errEnoughMatches) {
		return SearchResult{}, newFallbackError("ripgrep: %v", err)
	}
	if truncated {
		return SearchResult{Query: input.Query, Matches: matches, Truncated: true}, nil
	}

	trimmedStderr := strings.TrimSpace(stderr)
	if exitCode == 0 || exitCode == 1 || (len(matches) > 0 && trimmedStderr == "") {
		return SearchResult{Query: input.Query, Matches: matches, Truncated: false}, nil
	}

	if exitCode == 127 || rgUnavailablePattern.MatchString(trimmedStderr) {
		if trimmedStderr == "" {
			trimmedStderr = "ripgrep is unavailable on the remote host"
		}
		return SearchResult{}, newFallbackError("%s", trimmedStderr)
	}

	if trimmedStderr == "" {
		trimmedStderr = fmt.Sprintf("ripgrep exited with code %d", exitCode)
	}
	return SearchResult{}, errors.New(trimmedStderr)
}

// Keep the ripgrep file-size bound aligned with the fallback scanner.
func buildRipgrepSearchCommand(input SearchInput) string {
	parts := []string{
		"rg", "--json", "--line-number", "--column", "--fixed-strings",
		"--hidden", "--no-ignore", "--no-messages", "--max-filesize", "8M",
		"--glob", quoteForShell("!.git"),
		"--glob", quoteForShell("!**/.git/**"),
	}

	if !input.CaseSensitive {
		parts = append(parts, "--ignore-case")
	}

	parts = append(parts, "--", quoteForShell(input.Query), quoteForShell(input.RootPath))
	return strings.Join(parts, " ")
}

// quoteForShell mirrors quoteForShell in shell.ts: single-quotes value,
// escaping embedded single quotes the same way ('\”).
func quoteForShell(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}

var errEnoughMatches = errors.New("search limit reached")

// Go and rg return UTF-8 byte offsets, Monaco addresses UTF-16 code units.
func editorColumn(text string, offset int) int {
	column := 1
	for _, r := range text[:max(0, min(len(text), offset))] {
		column++
		if r > 0xffff {
			column++
		}
	}
	return column
}

func buildSearchPreview(lineText string, startIndex, matchLength int) string {
	if startIndex < 0 {
		startIndex = 0
	}
	if startIndex > len(lineText) {
		startIndex = len(lineText)
	}

	previewStart := startIndex - 48
	if previewStart < 0 {
		previewStart = 0
	}

	previewEnd := startIndex + matchLength + 48
	if previewEnd > len(lineText) {
		previewEnd = len(lineText)
	}
	if previewEnd < previewStart {
		previewEnd = previewStart
	}

	for previewStart < previewEnd && !utf8.RuneStart(lineText[previewStart]) {
		previewStart++
	}
	for previewEnd < len(lineText) && previewEnd > previewStart && !utf8.RuneStart(lineText[previewEnd]) {
		previewEnd--
	}
	return strings.TrimSpace(lineText[previewStart:previewEnd])
}

// --- SFTP scanning fallback --------------------------------------------------

func SearchByScanning(client FileSystem, input SearchInput) (SearchResult, error) {
	return scanWorkspace(context.Background(), client, input)
}

func scanWorkspace(ctx context.Context, client FileSystem, input SearchInput) (SearchResult, error) {
	maxResults := input.MaxResults
	if maxResults <= 0 {
		maxResults = DefaultSearchResultLimit
	}

	re, err := compileLiteralQuery(input.Query, input.CaseSensitive)
	if err != nil {
		return SearchResult{}, err
	}

	matches := []SearchMatch{}
	truncated := false

	var visit func(remotePath string) error
	visit = func(remotePath string) error {
		if len(matches) >= maxResults {
			truncated = true
			return nil
		}

		if ctx.Err() != nil {
			return ctx.Err()
		}
		info, statErr := client.Lstat(remotePath)
		if statErr != nil {
			return statErr
		}

		if info.IsDir() {
			entries, readErr := ReadDir(client, remotePath)
			if readErr != nil {
				return readErr
			}
			for _, entry := range entries {
				if entry.Name == ".git" {
					continue
				}
				if err := visit(entry.Path); err != nil {
					return err
				}
				if len(matches) >= maxResults {
					truncated = true
					return nil
				}
			}
			return nil
		}

		if !info.Mode().IsRegular() || info.Size() > MaxTextBytes {
			return nil
		}
		content, readErr := ReadFile(client, remotePath)
		if errors.Is(readErr, ErrTextUnsupported) {
			return nil
		}
		if readErr != nil {
			return readErr
		}

		lineIndex := -1
		for lineText := range strings.SplitSeq(content, "\n") {
			lineIndex++
			if ctx.Err() != nil {
				return ctx.Err()
			}
			lineText = strings.TrimSuffix(lineText, "\r")
			for _, loc := range re.FindAllStringIndex(lineText, maxResults-len(matches)) {
				matchLength := loc[1] - loc[0]
				if matchLength < 1 {
					matchLength = 1
				}
				matches = append(matches, SearchMatch{
					Path:    remotePath,
					Line:    lineIndex + 1,
					Column:  editorColumn(lineText, loc[0]),
					Preview: buildSearchPreview(lineText, loc[0], matchLength),
				})

				if len(matches) >= maxResults {
					truncated = true
					return nil
				}
			}
		}
		return nil
	}

	if err := visit(input.RootPath); err != nil {
		return SearchResult{}, err
	}

	return SearchResult{Query: input.Query, Matches: matches, Truncated: truncated}, nil
}

// compileLiteralQuery mirrors `new RegExp(escapeRegExp(query), caseSensitive
// ? 'g' : 'gi')`: a literal substring search (regex-escaped) with an
// optional case-insensitivity flag, expressed as a Go regexp so
// SearchByScanning can reuse FindAllStringIndex for non-overlapping matches.
func compileLiteralQuery(query string, caseSensitive bool) (*regexp.Regexp, error) {
	pattern := regexp.QuoteMeta(query)
	if !caseSensitive {
		pattern = "(?i)" + pattern
	}
	return regexp.Compile(pattern)
}
