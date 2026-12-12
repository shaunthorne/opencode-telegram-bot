# Classic assistant reply formatting

Set `MESSAGE_FORMAT_MODE=legacy` in the bot's environment and restart the bot. The default remains `markdown`; `raw` is unchanged.

Legacy replies use the standard Bot API `sendMessage`, `editMessageText` and `sendMessageDraft` with HTML parse mode. Code becomes ordinary code/pre entities (including the language for fenced code). Headings become bold, tables become aligned preformatted text, and lists use textual markers. Native rich-only elements such as images and rendered math have textual representations; supported document links retain the document-delivery flow.

The existing Markdown AST parser is reused, and each message is split by visible UTF-16 text length before escaping/wrapping each fragment. No external code or dependencies are required. The pre-0.24 renderer used explicit entities; HTML avoids managing offsets while keeping the same classic Telegram presentation. The alternative artickc project uses MarkdownV2 and MIT, like this project, but no code was imported.

Manual verification on Telegram iOS:
- Tap inline code and use the standard code block copy action; compare clipboard content with the source.
- Check normal, edit streaming and draft streaming modes, including incomplete fences and finalization.
- Check long code with emoji, backticks, slashes, indentation and blank lines; concatenate copied chunks.
- Check styles, nested lists, links with query strings, quotes, headings, tables, history and scheduled replies.
- Switch to markdown/raw and verify the previous behaviour is unchanged.

Related: https://github.com/grinev/opencode-telegram-bot/issues/300 and https://bugs.telegram.org/c/63502.
