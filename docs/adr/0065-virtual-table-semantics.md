# 0065 — Sanal tablo semantiği

Durum: Kabul edildi

## Bağlam

Inbox büyük veri kümelerinde az sayıda DOM satırı kullanmalı ve gerçek tablo başlıklarını korumalıdır.

## Karar

Yerel `table` öğesinde Scrollex görünür pencereyi hesaplar. Sanal görünüm sabit satır yüksekliği, yapışkan başlık ve aria-hidden boşluk satırları kullanır. Başlık toplam satır sayısına ve mutlak indekslere dahil edilir. Odağı taşıyan satır gerektiğinde pencere dışında da tutulur.

## Sonuçlar

Liste kaydırması tablo semantiğini ve klavye odağını korur. Küçük tablolar tüm satırları yerel yapıda gösterebilir.
