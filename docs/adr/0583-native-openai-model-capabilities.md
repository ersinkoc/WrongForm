# ADR 0583 — OpenAI model kataloğunda belgelenmiş yetenekler

Durum: Kabul edildi

## Bağlam

OpenAI model listeleme yanıtı model kimliklerini döndürür. Modelin görsel girdi, araç çağrısı ve yapılandırılmış çıktı yetenekleri model belgelerinde yayımlanır.

## Karar

Paketli sağlayıcı, resmî OpenAI origin'inde katalogda görülen modelleri belgelenmiş tam kimlikleriyle eşler. Katalog bir yeteneği doğrudan bildirirse o bilgi önceliklidir. Uyumluluk uçları kendi katalog verisini kullanır.

Bu eklentinin onaylı ağ hedefleri uzak hizmetlerdir. Eski `selfHosted` ayarı saklı yapılandırmalarda okunabilir, modelin yerel sayılmasına yetmez.

## Sonuçlar

Belirli OpenAI modelleri için görsel üretim ve bağlantı denetimi gerçek yetenek bilgisiyle çalışır. Kataloğa erişim mevcut onaylı uç üzerinden yapılır.

Kaynaklar: [model listeleme](https://developers.openai.com/api/reference/resources/models/methods/list), [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4), [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini), [GPT-4.1](https://developers.openai.com/api/docs/models/gpt-4.1), [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini).
