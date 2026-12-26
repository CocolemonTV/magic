# Magic for VS Code

Open a `.magic` file to use highlighting and snippets. In a trusted workspace,
saving the file runs `magic check`. Hover over an underline to see the problem
and the suggested fix.

If `magic` isn't on your PATH, set `magic.commandPath` in User Settings to
the absolute path of the executable, without arguments.

Use **Format Document** to run `magic fmt` on a temporary copy of the buffer.
To format on save, add this to your settings:

```json
{
  "[magic]": {
    "editor.defaultFormatter": "cocolemon.magic",
    "editor.formatOnSave": true
  }
}
```
