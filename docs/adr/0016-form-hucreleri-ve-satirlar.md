# 0016 — Form hücreleri ve repeat satırları

Durum: Kabul edildi

## Bağlam

Statik grafik şablon hücrelerini tutar. Aynı şablon, repeat satırlarında birden çok etkin örneğe ve geçici olarak gizlenmiş saklanan değerlere karşılık gelir.

## Karar

Satır verisi ve etkin hücre örnekleri ayrı tutulur. Küçülen repeat saklanan satırları korur ve etkin hücreleri kaldırır. Topolojik şablon sırası satır örnekleriyle çalıştırılır. Sonucu değişen hücre doğrudan bağımlılarını planlar.

## Sonuçlar

Taslak durumunda gizlenmiş satırlar korunur. Form durumu değer yolları ve hücre adresleriyle izlenir. Sayfa ve gönderim doğrulaması aynı etkin değerleri kullanabilir.
