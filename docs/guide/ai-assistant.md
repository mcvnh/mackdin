# How to use the AI assistant to build and explain circuits

Describe a circuit in your own words and the assistant draws it, runs it and checks the result. It can also change or explain the circuit on your board.

**You need your own API key** from an AI provider, which is separate from a chat subscription. The provider charges you for use; MackDin doesn't.

## Set it up

1. Choose **AI** in the toolbar.
2. Choose a **Provider**. **Get a key** opens the page where that provider gives you one.
3. Paste the key and choose **Save**.
4. Check the **Model**. Choose **Load models** to see what your key can use.
5. Choose **Done**.

![The AI settings, with the provider, API key, model and effort](images/ai-settings.png)

| Provider | What you need |
| --- | --- |
| **Anthropic (Claude)** | An API key. A model is already chosen |
| **OpenAI**, **OpenRouter**, **Google Gemini** | An API key, and a model you pick |
| **Ollama (on this computer)** | The free Ollama program running on your computer. No key |
| **Other (OpenAI-compatible)** | The service's address, and a key if it asks for one |

Pick a model that supports *tool calling*. Others can chat but can't edit the board.

With Anthropic you can also set the **Effort**: **Low** is faster and cheaper, **High** is more careful.

### Ollama

Ollama must be told to accept requests from MackDin. Start it with this command:

```bash
OLLAMA_ORIGINS=https://mackdin.com ollama serve
```

## Ask for something

Type in the box and press `Enter`. `Shift Enter` starts a new line.

| Ask | For example |
| --- | --- |
| Build | "Design an RC low-pass filter with a 1 kHz cutoff and show its frequency response" |
| Change | "Change the gain to 20 and check it" |
| Explain | "Explain how the circuit on the board works" |
| Lay out | "Put this on a breadboard" or "Move the LED to the edge of the perfboard" |
| Find a fault | "Why is this LED so dim?" |

**For better results,** give numbers to aim for, such as the supply voltage, the current or the frequency. Ask for one change at a time.

**Check the result yourself.** The assistant can be wrong. It works on the drawing and can't see your real [breadboard](breadboard.md) or [perfboard](perfboard.md), so check the wiring before you power it.

## Good to know

- Everything from one reply is a single undo step. Press `Ctrl Z` to take it all back.
- **Stop** ends a reply at any time.
- After 30 rounds of steps it stops by itself. Say "continue" to let it go on.
- **New chat** starts again. So does changing the provider or model.
- The chat is lost when you reload the page. The circuit isn't.
- It can't change a read-only shared circuit. Choose **Duplicate to edit** first.

## Your key and your data

- The key stays in this browser. It is forgotten when you close the tab, unless you turn on **Remember on this device**. Don't do that on a shared computer.
- Your messages and the circuit on the board go straight to the provider you chose, under its terms.
- MackDin's servers never receive the key or the chat, and neither is saved in circuits or links.
- **Remove** in the settings deletes the key from this browser.

## Related

- [Troubleshooting: AI assistant](troubleshooting.md#ai-assistant)
