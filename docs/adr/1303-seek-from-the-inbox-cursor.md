# ADR 1303 — Gelen kutusu imlecini dizin sınırı olarak uygula

Durum: Kabul edildi

## Bağlam

50 milyon yanıtlık provada devam sayfasının P95 değeri 690,15 ms oldu. Küçük PostgreSQL provasında genel plan, imleç satırını tekrar okudu ve zaman ile kimlik sınırını birleştirme filtresinde uyguladı.

## Karar

Varsayılan tarih azalan sıralamasında imlecin zamanını aynı kapsam koşullarıyla tek bir skaler alt sorguda oku. Zamanı ve mevcut imleç kimliğini ana sorgunun bileşik dizin sınırı olarak kullan. Özel sıralamalarda NULL ve yön kurallarını kullanan mevcut karşılaştırmayı sürdür.

## Sonuçlar

Varsayılan sırada zaman eşitliğini yine yanıt kimliği çözer. Silinmiş veya erişilemeyen imleç boş bir devam sayfası verir. PostgreSQL arama sınırını mevcut dizinlerde ve genel hazırlanmış planlarda kullanabilir. Kapasite eşiği ayrıca tam hacimde ölçülür.
