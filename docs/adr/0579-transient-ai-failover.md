# ADR 0579 — Geçici hatada yedek AI modeli

Durum: Kabul edildi

## Bağlam

Bir sağlayıcıdaki geçici kesinti yedek modeli gerektirebilir. Yanlış kimlik bilgisi, hatalı istek veya geçersiz çıktı başka bir üretim çağrısıyla tekrar edilmemeli.

## Karar

OpenAI uyumlu ve Anthropic adaptörleri reddedilen HTTP çağrısının durumunu SDK hata türüyle taşır. Gateway HTTP 408, 429, 5xx ve taşıma zaman aşımını geçici kabul eder. Ham hata gövdesi istemciye iletilmez. Yedek deneme yalnız ilk metin veya araç parçasından önce başlar ve aynı hazırlanmış isteği kullanır.

## Sonuçlar

Her çağrı kendi kota kaydını kapatır. İptal, kalıcı hata ve görünür çıktı sonrası kesinti ikinci çağrı oluşturmaz. Bu karar [ADR 0280](0280-ai-fallback-before-output.md) içindeki geçiş koşulunu daraltır.
