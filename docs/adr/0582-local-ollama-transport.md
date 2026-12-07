# ADR 0582 — Özel ağda yerel Ollama bağlantısı

Durum: Kabul edildi

## Bağlam

Yerel model API'si, eklentilerin genel ağ koruması tarafından erişime kapatılan adreslerde çalışır. Ollama yerel API'si, bulut özelliği açıkken uzak modelleri de sunabilir.

## Karar

Kurulum yöneticisi isteğe bağlı olarak tek bir origin ve kesin IP eşleşmesi tanımlar. Aynı makinede yalnız `http://127.0.0.1:11434`, özel ağda ise HTTPS kullanılır. İstek yolları GET `/api/tags`, POST `/api/show` ve POST `/api/chat` ile sınırlıdır. Yönlendirme izlenmez. Bu bağlantı yalnız paketli Ollama sağlayıcısına verilir.

Kurulum Ollama'yı `OLLAMA_NO_CLOUD=1` ile çalıştırır. Sağlayıcı, model ayrıntılarında uzak model veya uzak sunucu işareti gördüğünde üretimi reddeder. Model yetenekleri Ollama'nın model ayrıntısından alınır.

Kurulum, bulut özelliğini kapattığını yapılandırmada açıkça belirtir. Sağlayıcı yerel üretim yeteneğini bildiren modelleri listeler ve üretimden hemen önce model ayrıntısını yeniden denetler.

## Sonuçlar

Kuruluş kullanıcısı model seçer. Ağ hedefini ve yerel çalışma koşulunu kurulum yöneticisi belirler.

Kaynaklar: [Ollama yerel çalışma](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features), [model ayrıntısı](https://github.com/ollama/ollama/blob/main/docs/api.md#show-model-information).
