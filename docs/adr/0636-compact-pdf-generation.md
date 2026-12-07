# ADR 0636 — PDF üretim isteminde kompakt düzen örneği

Durum: Kabul edildi

## Bağlam

Yerleşik üretim şeması gerçek modelde çalıştı. Küçük yerel model on talimatın dördünde istek süresi içinde düzeni tamamlayamadı.

## Karar

İstemin ikinci sürümü kısa, eksiksiz ve geçerli bir örnek verir. İstenmedikçe boş başlık ve altbilgi, küçük bir gövde ve mevcut alan anahtarları kullanılır. Bir denemenin çıktı bütçesi 900 tokendir. Geçersiz sonuçlar aynı doğrulamayla yeniden denenir.

## Sonuçlar

Boyut ve zaman sınırları kullanıcıya geçerli bir tasarım dönmeden önce uygulanmaya devam eder. Başarı on talimatlık referansla ölçülür.
