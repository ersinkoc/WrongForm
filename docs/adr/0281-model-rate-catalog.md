# ADR 0281 — Kurulum model fiyat kataloğu

Durum: Kabul edildi

## Bağlam

AI kullanımı sağlayıcıların bildirdiği token adetleriyle ölçülür. Fiyat tarifeleri değişebilir ve bir kurulum farklı bir model fiyatı kullanabilir.

## Karar

`ai-gateway/pricing.json` standart örnek tarifeyi taşır. MFA doğrulanmış platform yöneticisi ETag ile model fiyatını geçersiz kılan kayıt ekleyebilir veya güncelleyebilir. Kurulum genelindeki singleton kaydı uygulama rolüne sadece fiyat okumasını açar. Her rezervasyon o andaki model fiyatını saklar. Yönetim formu USD ondalık tutarını tam mikro USD değerine dönüştürür ve çakışmada yazılan değerleri korur.

## Sonuçlar

Token maliyeti standart tarife tahminidir. Tarife önbellek ve katman ücretlerini içermez. Sonuçlanan makbuz tarihsel maliyeti korur ve fiyatı bilinmeyen model ölçümde fiyatlanmamış görünür.

Belgeler: [OpenAI standart fiyatları](https://developers.openai.com/api/docs/pricing), [Claude model fiyatları](https://platform.claude.com/docs/en/about-claude/pricing).
