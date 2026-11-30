# 0063 — Radix menü ve panel gezinmesi

Durum: Kabul edildi

## Bağlam

Admin ve form düzenleyicisi eylem menüleri, sekmeler ve açılır gruplar kullanır. Klavye gezinmesi yön tercihine ve devre dışı öğelere uymalıdır.

## Karar

Radix menü, Tabs ve Accordion parçalarını bileşik UI API'lerinde aç. Temalı CSS Modules kullan. Menü içeriği için `portalContainer` mevcut tenant kapsamını koruyan bir hedef kabul eder.

## Sonuçlar

Menü ve panel semantiği, odak ile yön davranışı ortak paket içinde kalır. Uygulamalar eylem ve etiketleri sağlar.
