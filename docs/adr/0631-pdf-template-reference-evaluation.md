# ADR 0631 — On PDF tasarım talimatını dosyaya kadar doğrula

Durum: Kabul edildi

## Bağlam

Bir düzenin şemadan geçmesi, baskı aşamasından da geçeceğini tek başına göstermez.

## Karar

On sentetik talimat ayrı ayrı üretim ucu ve gerçek Chromium kullanılarak denenir. Varsayılan kayıtlı koşuda hazırlanmış yanıtlar kullanılır. Açık model seçimi, onaylı yerel Ollama bağlantısıyla aynı vakaları çalıştırır. Sonuçta durum kodu, sayfa sayısı, model özeti ve yerel çıktılar yer alır.

## Sonuçlar

Kayıtlı koşu işleyicileri tekrarlanabilir biçimde sınar. Gerçek model koşusunda bütün öneriler geçerli bir PDF ve en az bir raster sayfa üretmelidir.
