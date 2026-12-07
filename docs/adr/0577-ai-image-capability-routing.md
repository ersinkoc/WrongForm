# ADR 0577 — Görsel istekleri model yeteneğine göre yönlendir

Durum: Kabul edildi

## Bağlam

Sağlayıcının görüntü girdisini desteklemesi, etkin seçilen modelin bu girdiyi alabileceğini göstermez. Model seçimi kuruluşun kendi sağlayıcı ayarı ve güncel katalog ile doğrulanmalı.

## Karar

Hazırlanan istekte görüntü varsa gateway aynı etkin sağlayıcının model kataloğunu 15 saniye içinde okur. Katalog isteği görsel baytlarını taşımaz. Her üretim denemesinden önce seçilen modelin `vision: true` özelliği aranır. Denetim kota ayrımından önce yapılır. Birincil ve yedek model aynı katalogdan doğrulanır.

## Sonuçlar

Katalogda bulunmayan veya görüntü desteği belirtilmeyen model, görsel üretimde yönlendirme hatası döndürür. Katalog bağlantısı ve istemci iptali üretimden önce sonuçlanır. Metin istekleri mevcut üretim yolunu kullanır.
