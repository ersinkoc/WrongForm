# ADR 0278 — OpenAI uyumlu sağlayıcı eklentisi

Durum: Kabul edildi

## Bağlam

OpenAI uyumlu uçlar, benzer istekleri farklı model bilgileri ve seçeneklerle sunar. Sağlayıcı SSE mesajlarının kodlama ve bölünme ayrıntılarını ortak okuyucuya bırakabilir.

## Karar

`ai-openai/chat` taban adresinden `/models` ve `/chat/completions` uçlarını çağırır. Tenant config'i token parametresi ve akışta usage isteğini uyarlayabilir. Manifest ve kurulum onayı bağlantı host'unu sınırlar. Sağlayıcı açıklıyorsa modelin yetenekleri ve bağlam boyutu döner.

SDK olay okuyucusu UTF-8, CRLF, LF, CR, yorumlar ve çok satırlı veri alanlarını tek bağlantıda işler. Gövde erken ayrılmada iptal edilir.

## Sonuçlar

Metin, araç, kullanım ve bitiş tek gateway biçiminde akar. Hata içeriği üst katmana taşınmaz. Ek genel uçlar için kurulumun açık host onayı gerekir.

Belgeler: [OpenAI akış olayları](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events), [OpenRouter model listesi](https://openrouter.ai/docs/api/api-reference/models/get-models), [HTML olay akışı](https://html.spec.whatwg.org/multipage/server-sent-events.html#parsing-an-event-stream).
