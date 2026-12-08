# ADR 0968 — Sürüm farkındaki migration'larda uyumluluk denetimi

Durum: Kabul edildi

## Bağlam

Yeni ve eski API örnekleri yükseltme sırasında aynı PostgreSQL şemasını kullanır. Yayından önce sürüm farkındaki SQL doğrudan denetlenebilmelidir.

## Karar

`pnpm migration:lint <dosya.sql> ...` açıkça verilen dosyaları denetler. Sütun silme, sütun yeniden adlandırma, yerinde tip değiştirme ve varsayılansız zorunlu sütun ekleme daraltma sayılır. Tip değişiklikleri PostgreSQL'in bazı durumlarda tabloyu yeniden yazması ve eski sürümün beklediği veri biçimini değiştirmesi nedeniyle ayrı yürütülür. İlk boş olmayan satırdaki `-- wrongform:migration contract` işareti dosyayı açıkça daraltma aşamasına ayırır.

## Sonuçlar

Denetim, belirtilen dosyalardaki doğrudan DDL'yi kapsar. Çalışma anında oluşturulan SQL ve eski sürümle birlikte çalışma davranışı veritabanı ve yükseltme provalarında doğrulanır.
