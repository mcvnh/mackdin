# AI assistant

The assistant builds, changes and explains circuits from a description. It works with your own API key, and the provider bills you for its use.

## Set it up

1. Click **AI** in the toolbar.
2. Choose a provider. Anthropic starts with a model chosen; for the others, pick a model.
3. Paste your API key. Ollama doesn't need one.

| Provider | Needs |
| --- | --- |
| Anthropic (Claude), OpenAI, OpenRouter, Google Gemini | An API key from that provider |
| Ollama | Ollama running on your computer, allowing requests from the site |
| Other | The address of an OpenAI-compatible API, and a key if it wants one |

For Ollama, start it with the site's address:

```bash
OLLAMA_ORIGINS=https://mackdin.com ollama serve
```

Choose a model that supports tool calling, since that is how the assistant edits the board.

## Ask for something

- "An RC low-pass filter at 1 kHz"
- "Why is this LED so dim?"
- "Change the gain to 20 and check it"

It places and wires the parts, picks an analysis, runs it and reads the results. Give it numbers to aim for, and check the result yourself as you would any design.

- Everything from one reply is a single undo step.
- **Stop** ends a reply at any time. After 30 rounds of steps it stops by itself; say "continue" to let it go on.
- Changing the provider or model starts a fresh conversation. The chat isn't kept after a reload.
- It can use your components, and prepare a circuit to become one. You choose **Make component** yourself.
- It can't edit a read-only shared circuit.

## Where your key and data go

- The key stays in this browser: in this tab only, or on this device if you tick **Remember on this device**. It isn't saved in circuits or links.
- Your messages and your circuit go straight from your browser to the provider you chose, under that provider's terms.
- MackDin's server never receives the key or the chat.
