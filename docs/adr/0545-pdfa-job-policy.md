# ADR 0545 — Otomatik PDF arşiv tercihini iş kaydında sakla

Durum: Kabul edildi

## Bağlam

Bir kuruluş arşiv PDF'ini varsayılan seçebilmeli ve formun yayımlanmış ayarı bunu değiştirebilmeli.

## Karar

Otomatik yerleşimde yayımlanmış `print.pdfa` önce, kuruluşun `settings.pdfa` değeri sonra gelir. Kapalı varsayılan korunur. İstek anında hesaplanan karar iş kaydına yazılır. İşçi paketteki sRGB profiliyle arşiv üstverisini ekler. Arşiv işinde son kanca salt okunur olabilir; bayt değiştirirse iş başarısız olur. PDF/A'yı koruyan imzalı dönüşüm ayrıca doğrulanmalıdır.

## Sonuçlar

Ayar güncellemesi kuyruktaki işi değiştirmez. Tasarlanmış ve mevcut PDF yerleşimleri olağan PDF akışını kullanır. Eski işler arşiv bayrağı kapalı olarak tamamlanır.
