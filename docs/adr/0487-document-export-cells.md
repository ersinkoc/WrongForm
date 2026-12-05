# ADR 0487 — Otomatik PDF'de alan hücreleri

Durum: Kabul edildi

## Bağlam

Biçimli metin ve adres gibi alanların kayıt biçimi, doğrudan belgeye basılmak için tasarlanmadı. Alanlar dışa aktarımda düz metin olarak okunabilen hücreler sağlayabilir.

## Karar

Belge işçisi özgün yayının etkin ve kilitli alan katkılarını kullanır. Eşleşen tip sürümünün `export.cells` işlevine yayın özellikleri, kaydedilen veya hesaplanan değer ve yanıt dili verilir. Çıktı skaler hücre dizisi olarak doğrulanır ve hücreler ayrı satırlara yazılır. Boş hücreler atlanır. Kaydedilmiş seçimler motorun çözdüğü etiketlerle görünür. Görünmeyen, pasif veya hassas alanlar için hücre işlevi çağrılmaz.

## Sonuçlar

Özel printer olmadan da bileşik alan çıktıları okunabilir. Belge üretimi aynı yayına bağlı kalır ve alanın dışa aktarma işlevi için ağ çağrısı yapmaz.
