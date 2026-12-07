# ADR 0703 — Yerel modelin veri anahtarını düğüm kimliğinden önce al

Durum: Kabul edildi

## Bağlam

Model yeni alanın türünü ve Türkçe etiketini doğru buldu. Düğüm kimliğinden ürettiği yerel sözcüğü, kullanıcı tarafından açıkça verilen teknik veri anahtarı yerine kullandı.

## Karar

Ollama üretim şeması veri anahtarını `dataKey` olarak düğüm kimliğinden önce ister. Sağlayıcı bu değeri kanonik `key` alanına dönüştürür. Düğüm kimliği ve eklenti ayarları kendi değerlerini korur.

## Sonuçlar

Kural ifadeleri ve alan anahtarları normal taslak denetimine girer.
