# ADR 0431 — Çalışma kitabı sayfaları ve repeat tabloları

Durum: Kabul edildi

## Bağlam

Formun ana yanıtları ve repeat öğeleri aynı dışa aktarma işinde farklı tablolara ayrılabilir. Excel'in satır, kolon ve hücre sınırları çıktı biçimine yansır.

## Karar

SDK ana tabloya ek olarak adlandırılmış `tables` akışı taşır. XLSX ana tabloyu ve ek tabloları ayrı sayfalara yazar. ZIP ek tabloları `tables/` altında CSV dosyaları olarak saklar. Tarih ve UTC tarih-saat biçimleri kolon isteğiyle uygulanır. XLSX formül görünümlü metni metin hücresi olarak yazar.

Paylaşılan metinler 4.096 kayıt ve toplam 262.144 UTF-16 kod birimiyle sınırlıdır. Sonraki yeni metinler kendi hücresine alınır. Excel'in 15 basamak kesinliği dışındaki değerler metin olarak korunur. Satır, kolon ve hücre sınırı aşılırsa iş hata verir.

## Sonuçlar

Çalışma kitabı başlıkları locale ile çözülür. Repeat tabloları ana yanıtın sütunlarından bağımsız kalır. Hafıza, satır sayısıyla büyümez. LibreOffice doğrulaması yayımlanan paket üzerinden çalıştırılır.

[ECMA-376](https://ecma-international.org/publications-and-standards/standards/ecma-376/), [Microsoft Excel sınırları](https://support.microsoft.com/en-us/excel/excel-specifications-and-limits)
