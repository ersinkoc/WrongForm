# ADR 0649 — Yerel görsel çıkarımın zaman sınırı

Durum: Kabul edildi

## Bağlam

Sentetik A4 sayfası küçültülmüş girdide okunabildi. Üretim akışının 150 dpi rasterı, yerel CPU üzerinde 120 saniyelik taşıma zaman sınırına takıldı.

## Karar

Ollama'ya görsel taşıyan üretim isteği azami 240 saniye çalışır. Metin, model kataloğu ve bağlantı denetimi mevcut süreyi kullanır. Sayfalı dijitalleştirme işi, 20 sayfa ve sayfa başına iki denemeyi kapsayan üç saatlik kuyruk sınırına sahiptir.

## Sonuçlar

Sayfalar ayrıntı kaybı olmadan işlenebilir. İptal ve kota denetimleri aynı sağlayıcı yolunda uygulanır.
