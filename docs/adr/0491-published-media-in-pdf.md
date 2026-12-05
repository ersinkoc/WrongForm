# ADR 0491 — Otomatik PDF'de yayın görseli

Durum: Kabul edildi

## Bağlam

Form tasarımındaki bir görsel yanıtın bağlamını taşır. Belge, cevap gönderilirken etkin olan yayın sürümüne bağlıdır.

## Karar

Görünür `displayPrint` görsel blokları opak dosya kimliği, alternatif metin ve mantıksal hizalama taşır. İşçi yalnız özgün kuruluş, form, yayın sürümü ve çalışma alanı eşleşen `form_media` kayıtlarını okur. Temiz, süresi dolmamış PNG, JPEG ve WebP baytları mevcut SHA-256 ve görüntü bütçesiyle doğrulanır. Yayın görsellerine form sırasıyla öncelik verilir ve kalan bütçe yanıt eklerine ayrılır.

Yayın varlıkları ve yanıt ekleri ayrı eşlemelerden çizilir. Elde edilemeyen görsel için alternatif metin basılır. Alternatif metin boşsa blok atlanır. Kaynağın opak bellek yolu mevcut çevrimdışı PDF taşımasıyla çözülür.

## Sonuçlar

Daha yeni bir yayındaki görsel geçmişte kaydedilen yanıtın belgesine karışmaz. Çalışma alanı ve dosya sahipliği sınırları belge üretiminde de uygulanır.
