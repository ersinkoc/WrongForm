# ADR 0515 — Ad alanlı PDF öğesi kaydı

Durum: Kabul edildi

## Bağlam

Tasarlanmış şablonlar, kurulumda etkin eklentilerin ek bloklarını kullanabilir. Bu blokların girdileri ve yanıt verisine erişimi baskı sözleşmesine uymalıdır.

## Karar

`pdfElements` kayıt defteri yerel öğe adını, vld props şemasını, varsayılan props değerini ve HTML üretim işlevini denetler. Tenantın etkin kayıtları tam adla seçilir. Çalıştırılan öğe yalnız doğrulanmış props, basılabilir WFX kapsamı ve belge metadata’sını alır. HTML parçası en fazla 250.000 karakterdir.

## Sonuçlar

Eklenti açılmadan, varsayılan props geçersizken veya belge props değeri şemaya uymadığında eleman çalıştırılmaz. SDK'nın baskı girişi de aynı dar modeli taşır.
