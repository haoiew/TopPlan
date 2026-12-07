use serde::Serialize;
use serde_json::Value;
use std::{env, fs, path::PathBuf};
use tauri::{AppHandle, Manager};

const MODELS_URL: &str = "https://opencode.ai/inference/go/v1/models";
pub const CHAT_URL: &str = "https://opencode.ai/inference/go/openai/v1/chat/completions";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoModel {
    pub id: String,
    name: String,
    free: bool,
    pub reasoning_effort: Option<String>,
    pub accepts_images: bool,
    pub output_limit: Option<u64>,
}

pub fn api_key(app: &AppHandle, configured: &str) -> Result<String, String> {
    if !configured.trim().is_empty() {
        return Ok(configured.trim().to_owned());
    }
    if let Ok(value) = env::var("OPENCODE_GO_API_KEY") {
        if !value.trim().is_empty() {
            return Ok(value.trim().to_owned());
        }
    }
    let data_dir = env::var_os("XDG_DATA_HOME")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            app.path()
                .home_dir()
                .ok()
                .map(|home| home.join(".local/share"))
        });
    let local_key = data_dir
        .and_then(|path| fs::read_to_string(path.join("opencode/auth.json")).ok())
        .and_then(|data| serde_json::from_str::<Value>(&data).ok())
        .and_then(|data| {
            let provider = data.get("opencode-go")?;
            if provider.get("type")?.as_str()? != "api" {
                return None;
            }
            provider
                .get("key")?
                .as_str()
                .map(str::trim)
                .filter(|key| !key.is_empty())
                .map(str::to_owned)
        });
    local_key.ok_or_else(|| "请在「设置 → 智能整理」填写 OpenCode Go API Key。".to_owned())
}

fn parse_models(body: &Value) -> Result<Vec<GoModel>, String> {
    let entries = body
        .get("data")
        .and_then(Value::as_array)
        .ok_or("OpenCode Go 返回了无法识别的模型目录。")?;
    let mut models: Vec<GoModel> = entries
        .iter()
        .filter_map(|entry| {
            if entry
                .get("type")
                .and_then(Value::as_str)
                .is_some_and(|kind| kind != "chat")
            {
                return None;
            }
            let id = entry.get("id")?.as_str()?.trim();
            if id.is_empty() {
                return None;
            }
            let input = entry
                .pointer("/cost/text/input/price")
                .and_then(Value::as_f64);
            let output = entry
                .pointer("/cost/text/output/price")
                .and_then(Value::as_f64);
            let free = match (input, output) {
                (Some(input), Some(output)) => input == 0.0 && output == 0.0,
                _ => {
                    input.unwrap_or(0.0) == 0.0
                        && output.unwrap_or(0.0) == 0.0
                        && id.ends_with("-free")
                }
            };
            let efforts = entry
                .pointer("/capabilities/reasoning/effort")
                .and_then(Value::as_array);
            let reasoning_effort = ["max", "xhigh", "high", "medium", "low", "minimal", "none"]
                .into_iter()
                .find(|effort| {
                    efforts.is_some_and(|values| {
                        values.iter().any(|value| value.as_str() == Some(*effort))
                    })
                })
                .map(str::to_owned);
            let accepts_images = entry
                .pointer("/modalities/input")
                .and_then(Value::as_array)
                .is_some_and(|modalities| {
                    modalities
                        .iter()
                        .filter_map(Value::as_str)
                        .any(|kind| kind == "image" || kind.starts_with("image/"))
                });
            Some(GoModel {
                id: id.to_owned(),
                name: entry
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or(id)
                    .to_owned(),
                free,
                reasoning_effort,
                accepts_images,
                output_limit: entry.pointer("/limit/output").and_then(Value::as_u64),
            })
        })
        .collect();
    models.sort_by(|left, right| {
        right
            .free
            .cmp(&left.free)
            .then_with(|| {
                right
                    .reasoning_effort
                    .is_some()
                    .cmp(&left.reasoning_effort.is_some())
            })
            .then_with(|| right.id.ends_with("-free").cmp(&left.id.ends_with("-free")))
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
            .then_with(|| left.id.cmp(&right.id))
    });
    Ok(models)
}

pub async fn models(client: &reqwest::Client, api_key: &str) -> Result<Vec<GoModel>, String> {
    let response = client
        .get(MODELS_URL)
        .bearer_auth(api_key)
        .timeout(std::time::Duration::from_secs(25))
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(super::map_ai_http_error(status.as_u16(), &body));
    }
    let body = response
        .json::<Value>()
        .await
        .map_err(|error| error.to_string())?;
    parse_models(&body)
}

pub fn select_model<'a>(catalog: &'a [GoModel], id: &str) -> Result<&'a GoModel, String> {
    if id.trim().is_empty() {
        catalog.iter().find(|model| model.free).ok_or_else(|| {
            "当前 OpenCode Go 目录中没有免费模型。可在设置中手动选择一个模型。".to_owned()
        })
    } else {
        catalog
            .iter()
            .find(|model| model.id == id)
            .ok_or_else(|| format!("OpenCode Go 当前无法使用模型 {id}，请刷新目录并重新选择。"))
    }
}

pub fn text_only(messages: &mut [Value]) {
    for message in messages {
        if let Some(parts) = message.get_mut("content").and_then(Value::as_array_mut) {
            parts.retain(|part| part.get("type").and_then(Value::as_str) == Some("text"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn selects_an_entitled_free_chat_model_and_its_highest_supported_effort() {
        let models = parse_models(&json!({"data": [
            {"id":"paid", "type":"chat", "cost":{"text":{"input":{"price":1},"output":{"price":2}}}},
            {"id":"fake-free", "type":"chat", "cost":{"text":{"input":{"price":0},"output":{"price":2}}}},
            {"id":"free-embedding", "type":"embedding", "cost":{"text":{"input":{"price":0},"output":{"price":0}}}},
            {"id":"example-free", "type":"chat"},
            {"id":"zero-price", "type":"chat", "cost":{"text":{"input":{"price":0},"output":{"price":0}}},
             "capabilities":{"reasoning":{"effort":["high","max","xhigh"]}}},
        ]})).unwrap();
        let ids: Vec<_> = models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["zero-price", "example-free", "fake-free", "paid"]);
        assert_eq!(
            select_model(&models, "")
                .unwrap()
                .reasoning_effort
                .as_deref(),
            Some("max")
        );
        assert_eq!(select_model(&models, "paid").unwrap().id, "paid");
        assert!(select_model(&models[2..], "").is_err());
    }
}
