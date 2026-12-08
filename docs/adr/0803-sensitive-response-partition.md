# ADR 0803 — Hassas yanıt alanlarını ayır

Durum: Kabul edildi

## Bağlam

Yanıt dizileri ve tekrarlayan gruplar hassas ve olağan alanları birlikte taşıyabilir. Saklama için ayrılan iki nesnenin yeniden birleştirilmesi özgün veri yapısını korumalıdır.

## Karar

- Yanıtın sabit yayını anahtarların kapsamını belirler. Hassas ve yayında tanımsız değerler şifreli nesneye, diğer değerler düz metin nesnesine konur.
- Tekrarlayan grubun açık ve şifreli kopyaları aynı satır dizilimini kullanır. Şifreli alanı olmayan grubun yalnız açık kopyası oluşturulur.
- Yetkili birleştirme aynı yayın üzerinden yürür. Şifreli değer bulunan alan o sürümden okunur. Satır sayıları uyuşmazsa çözme işlemi güvenli hata verir.

## Sonuçlar

Düz metin projeksiyonu hassas yaprak verisini taşımaz. Yetkili okuma tekrarlı alanların satır sırasını ve özgün değerlerini korur.
