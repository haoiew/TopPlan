# Xiaomi MiMo API — Official Documentation Fact Sheet

Historical provider research from the v0.4.0 development cycle. For TopPlan's current provider selection and configuration, see the [Quick Notes implementation guide](../design/quick-notes-design.md#ai-整理与数据边界).

> Researched from the official docs at `mimo.mi.com` (raw markdown served under `https://mimo.mi.com/static/docs/...`, indexed by `https://mimo.mi.com/llms.txt`). All facts below are quoted from those pages; the raw .md files were fetched directly on this research date. Anything not stated in the docs is marked **not documented**.

## 1. API base URL and chat completion endpoint

**The API host is `api.xiaomimimo.com`, not `mimo.mi.com`.** `mimo.mi.com` is only the documentation site.

From [First API Call](https://mimo.mi.com/docs/zh-CN/quick-start/summary/first-api-call) (`quick-start/summary/first-api-call.md`):

- Pay-as-you-go MiMo API (OpenAI compatibility): BASE_URL = `https://api.xiaomimimo.com/v1`
- Pay-as-you-go (Anthropic compatibility): BASE_URL = `https://api.xiaomimimo.com/anthropic`
- Token Plan (OpenAI compatibility): BASE_URL = `https://token-plan-cn.xiaomimimo.com/v1`
- Token Plan (Anthropic compatibility): BASE_URL = `https://token-plan-cn.xiaomimimo.com/anthropic`

Chat completion endpoint, from [OpenAI Chat Completions API](https://mimo.mi.com/docs/zh-CN/api/chat/openai-api) (`api/chat/openai-api.md`):

```bash
https://api.xiaomimimo.com/v1/chat/completions
```

List-models endpoint, from [List Models](https://mimo.mi.com/docs/zh-CN/api/model/list-models): `https://api.xiaomimimo.com/v1/models`.

> **Implementation note for the feature**: a standard OpenAI-compatible client configured with `base_url = https://api.xiaomimimo.com/v1` will POST to `https://api.xiaomimimo.com/v1/chat/completions` — matches the docs exactly. Use the pay-as-you-go base URL + `sk-` key for a simple occasional-call app.

## 2. Authentication

Header format — two documented options, pick one (from [OpenAI Chat Completions API](https://mimo.mi.com/docs/zh-CN/api/chat/openai-api) and [List Models](https://mimo.mi.com/docs/zh-CN/api/model/list-models)):

```json
api-key: $MIMO_API_KEY
Content-Type: application/json
```

or

```json
Authorization: Bearer $MIMO_API_KEY
Content-Type: application/json
```

So the key works both as the `api-key` header and as a standard Bearer token. An OpenAI SDK passing `api_key=` sends `Authorization: Bearer` — supported.

Key formats (from [FAQ – API Integration](https://mimo.mi.com/docs/zh-CN/quick-start/faq/api-integration)):

- Pay-as-you-go API key: `sk-xxxxx` — used for pay-as-you-go billing.
- Token Plan key: `tp-xxxxx` — only for Token Plan subscription; **the two are independent and cannot be mixed**.

How a key is obtained (from [First API Call](https://mimo.mi.com/docs/zh-CN/quick-start/summary/first-api-call)):

- Login with a Xiaomi account (register at the Console `https://platform.xiaomimimo.com/#/console/usage` or `https://id.mi.com/`).
- Pay-as-you-go: create the key at Console → API Keys: `https://platform.xiaomimimo.com/#/console/api-keys`.
- Token Plan: after subscribing, the exclusive key/Base URL are shown at `https://platform.xiaomimimo.com/#/console/plan-manage`; **the key is only visible/copyable at creation — save it**.
- Domestic users must complete real-name authentication before recharging/purchasing (FAQ – Account).
- Keys are region-scoped: the FAQ says different Base URLs + Keys are returned based on the account's region and are not interoperable; no overseas-specific URL string is documented.

## 3. Model IDs (exact strings)

From [Models](https://mimo.mi.com/docs/zh-CN/quick-start/summary/model) (`quick-start/summary/model.md`). The request-body ID equals the display ID:

| Model ID | Capabilities |
|---|---|
| `mimo-v2.5-pro` | Text generation, deep thinking, streaming, function call, structured output, web search |
| `mimo-v2.5` | Text generation, **full-modal understanding (image/audio/video)**, deep thinking, streaming, function call, structured output, web search |

- Context window 1M tokens, max output 128K (both `mimo-v2.5-pro` and `mimo-v2.5`).
- Other IDs: `mimo-v2.5-asr` (speech recognition), `mimo-v2.5-tts`, `mimo-v2.5-tts-voiceclone`, `mimo-v2.5-tts-voicedesign` (speech synthesis).
- Deprecated (as of 2026-06-30 00:00): `mimo-v2-pro`, `mimo-v2-omni`, `mimo-v2-flash`, `mimo-v2-tts` — "Please switch to the new models as soon as possible."

**Default model `mimo-v2.5` is a valid, current model ID** and is the multimodal one (images!). If a text-only model is preferred, `mimo-v2.5-pro`.

## 4. Request body JSON shape (OpenAI-compatible)

Yes — the platform is OpenAI Chat Completions compatible ("compatible with OpenAI API and Anthropic API formats. You can use existing SDKs"). Documented request-body parameters (from `api/chat/openai-api.md`): `messages` (required; roles developer/system/user/assistant/tool), `model` (required), `max_completion_tokens`, `temperature` (0–1.5), `top_p` (0.01–1.0), `stream`, `stop`, `frequency_penalty`, `presence_penalty`, `response_format`, `thinking` (enable/disable chain-of-thought), `tool_choice`, `tools` (function + web-search tool). Multimodal content parts: `image_url`, `input_audio`, `video_url` for user messages.

Canonical curl example, verbatim from [First API Call](https://mimo.mi.com/docs/zh-CN/quick-start/summary/first-api-call):

```bash
curl --location --request POST 'https://api.xiaomimimo.com/v1/chat/completions' \
--header "api-key: $MIMO_API_KEY" \
--header "Content-Type: application/json" \
--data-raw '{
    "model": "mimo-v2.5-pro",
    "messages": [
        {
            "role": "system",
            "content": "You are MiMo, an AI assistant developed by Xiaomi. Today is date: Tuesday, December 16, 2025. Your knowledge cutoff date is December 2024."
        },
        {
            "role": "user",
            "content": "please introduce yourself"
        }
    ],
    "max_completion_tokens": 1024,
    "temperature": 1.0,
    "top_p": 0.95,
    "stream": false,
    "stop": null,
    "frequency_penalty": 0,
    "presence_penalty": 0
}'
```

Python equivalent (OpenAI SDK, from the same page):

```python
import os
from openai import OpenAI

client = OpenAI(
    api_key=os.environ.get("MIMO_API_KEY"),
    base_url="https://api.xiaomimimo.com/v1"
)

completion = client.chat.completions.create(
    model="mimo-v2.5-pro",
    messages=[{"role": "system", "content": "..."}, {"role": "user", "content": "please introduce yourself"}],
    max_completion_tokens=1024,
    temperature=1.0,
    top_p=0.95,
    stream=False,
    stop=None,
    frequency_penalty=0,
    presence_penalty=0
)
print(completion.model_dump_json())
```

The docs recommend setting a system prompt identifying the assistant as MiMo with knowledge cutoff **December 2024**.

## 5. Response JSON shape and streaming

Non-streaming response = standard OpenAI `chat.completion` shape (from `api/chat/openai-api.md`, "Chat response object"): `{ id, object: "chat.completion", created, model, choices[ { index, finish_reason, message: { role, content, reasoning_content, tool_calls, annotations, error_message } } ], usage: { prompt_tokens, completion_tokens, total_tokens, completion_tokens_details: { reasoning_tokens }, prompt_tokens_details: { cached_tokens, image_tokens, audio_tokens, video_tokens }, web_search_usage: { tool_usage, page_usage } } }`.

MiMo-specific extra field: **`reasoning_content`** (the model's reasoning text before the final answer, present in thinking mode). For multi-turn tool calls in thinking mode, the docs require keeping previous `reasoning_content` in subsequent `messages` arrays ("it is recommended to keep all previous reasoning_content in the messages array ... to achieve the best performance").

Streaming: **supported**. `stream: true` streams via server-sent events (SSE): "If set to true, the model response data will be streamed to the client as it is generated using server-sent events." Stream chunks are `chat.completion.chunk` objects with `choices[].delta = { content, reasoning_content, role, tool_calls }`. "Streaming Output" is listed as a model capability for `mimo-v2.5`/`mimo-v2.5-pro`.

## 6. Image input (multimodal)

**Yes — `mimo-v2.5` accepts images via OpenAI `image_url` content parts.** From [Image Understanding](https://mimo.mi.com/docs/zh-CN/quick-start/usage-guide/multimodal-understanding/image-understanding): "Currently, only the `mimo-v2.5` model is supported" for image understanding. Two input methods:

- Public image URL: `{"type": "image_url", "image_url": {"url": "https://..."}}`
- Base64 data URI: `{"type": "image_url", "image_url": {"url": "data:{MIME_TYPE};base64,$BASE64_IMAGE"}}`

Canonical example (verbatim):

```json
{
    "model": "mimo-v2.5",
    "messages": [
        {
            "role": "user",
            "content": [
                { "type": "image_url", "image_url": { "url": "https://example-files.cnbj1.mi-fds.com/example-files/image/image_example.png" } },
                { "type": "text", "text": "please describe the content of the image" }
            ]
        }
    ],
    "max_completion_tokens": 1024
}
```

Constraints (documented): formats **JPEG, PNG, GIF, WebP, BMP**; single image ≤ **50 MB** (URL file or base64 string); multi-image input supported (count limited by context length); image tokens appear in `usage.prompt_tokens_details.image_tokens`; local file upload is **not** supported (URL or base64 only). Error 404 can mean "the requested endpoint or model does not support image input capability."

## 7. Rate limits, quotas, pricing

Rate limits (from [Rate Limit](https://mimo.mi.com/docs/zh-CN/api/guidance/rate-limit) and [Models](https://mimo.mi.com/docs/zh-CN/quick-start/summary/model)), per account per model — RPM/TPM are summed across all API keys of the account for the same model:

| Model | RPM | TPM |
|---|---|---|
| `mimo-v2.5` | 100 | 10M |
| `mimo-v2.5-pro` | 100 | 10M |

Over-limit → HTTP **429**; docs recommend retry with exponential backoff. (ASR: 100 RPM / 10K TPM; TTS series: 100 RPM / 10M TPM.)

Pay-as-you-go pricing per 1M tokens (from [API Pricing](https://mimo.mi.com/docs/zh-CN/price/pay-as-you-go); unit: RMB (CN) or USD (overseas)):

| Model | Input (cache hit) | Input (cache miss) | Output |
|---|---|---|---|
| `mimo-v2.5` | ¥0.02 / $0.0028 | ¥1.00 / $0.14 | ¥2.00 / $0.28 |
| `mimo-v2.5-pro` | ¥0.025 / $0.0036 | ¥3.00 / $0.435 | ¥6.00 / $0.87 |

- Prompt cache: cache-hit billed at the lower rate; **cache write currently free** (limited-time).
- Web Search plugin billed per invocation: ¥16/1000 (domestic), $5/1000 (overseas); model tokens for fetched pages billed at the standard rate.
- TTS series currently free for a limited time; ASR billed by audio duration (¥0.5/h, $0.074/h).
- News (2026-05-27 00:00 Beijing time): MiMo-V2.5 series **permanent price reduction** (up to 99%), input pricing no longer differentiated by length; Token Plan usage increased 5–8×.

Token Plan subscription (from `price/token-plan.md`): monthly tiers **$6/¥39, $16/¥99, $50/¥329, $100/¥659** (yearly: $63.36/¥411.84 … $1056.00/¥6959.04). Token-plan keys and pay-as-you-go keys are not interoperable; token-plan quota exhaustion also surfaces as 429.

Free tier: **not documented** — the free public-beta period ended; only a referral program exists. Pay-as-you-go ("Charged based on actual usage, suitable for light use") is the documented fit for an occasional-call desktop app; it requires a recharged account balance (domestic recharge requires real-name authentication).

## Implementation-relevant extras

- `max_completion_tokens` is the documented max-token field for the OpenAI-format endpoint (not `max_tokens`).
- `thinking` (bool) controls chain-of-thought; in thinking mode, `temperature`/`top_p` are forced to 1.0 / 0.95 for `mimo-v2.5`/`mimo-v2.5-pro` (documented in [Model Hyperparameters](https://mimo.mi.com/docs/zh-CN/api/guidance/model-hyperparameters)).
- `response_format` supports structured output (text / JSON object).
- Timeout guidance (FAQ): set reasonable connection/read timeouts, exponential-backoff retries, use streaming for long responses.
- Error codes (documented): 400 invalid format, 401 auth (missing/invalid key, or mixing Token Plan + pay-as-you-go keys), 402 insufficient balance, 403 region/risk-control block, 404 model/endpoint without image support, 421 content filter, 429 too many requests / quota exhausted, 500 server error, 503 overloaded.

## Sources

- llms.txt index: https://mimo.mi.com/llms.txt
- First API Call: https://mimo.mi.com/docs/zh-CN/quick-start/summary/first-api-call
- Models: https://mimo.mi.com/docs/zh-CN/quick-start/summary/model
- OpenAI Chat Completions API: https://mimo.mi.com/docs/zh-CN/api/chat/openai-api
- List Models: https://mimo.mi.com/docs/zh-CN/api/model/list-models
- Rate Limit: https://mimo.mi.com/docs/zh-CN/api/guidance/rate-limit
- Error Codes: https://mimo.mi.com/docs/zh-CN/api/guidance/error-codes
- Image Understanding: https://mimo.mi.com/docs/zh-CN/quick-start/usage-guide/multimodal-understanding/image-understanding
- Model Hyperparameters: https://mimo.mi.com/docs/zh-CN/api/guidance/model-hyperparameters
- API Pricing (pay-as-you-go): https://mimo.mi.com/docs/zh-CN/price/pay-as-you-go
- Token Plan pricing: https://mimo.mi.com/docs/zh-CN/price/token-plan
- FAQ – Account & Authentication: https://mimo.mi.com/docs/zh-CN/quick-start/faq/account
- FAQ – API Integration: https://mimo.mi.com/docs/zh-CN/quick-start/faq/api-integration
- News – V2.5 price adjustment: https://mimo.mi.com/docs/zh-CN/news/latest/v2.5-price-update
- Console (API keys): https://platform.xiaomimimo.com/#/console/api-keys
