# 0014 — Metin, para ve desen eşleştirme

Durum: Kabul edildi

## Bağlam

Yayın denetimleri tek başına geri izlemeli eşleştirmenin maliyetini sınırlamıyor. Metin, para ve dosya yardımcılarının yerel biçim ve birim sınırları belirtilmemişti.

## Karar

Doğrulanmış desen, tek atom ve konum geçişlerine ayrılır. Her düğüm/konum sonucu saklanır ve çalışma sayacı tüm geçişleri sınırlar. Metin biçimi form dilini kullanır. Para güvenli alt birim tamsayısı olarak saklanır. Dosya toplamı 1.048.576 baytlık birimle döner.

## Sonuçlar

İfade ve validator aynı bütçeli eşleştiriciyi kullanabilir. `label` etkin seçenekleri çağıranın sağladığı alan çözümleyicisinden alır.
