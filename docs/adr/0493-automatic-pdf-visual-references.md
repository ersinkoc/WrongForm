# ADR 0493 — Otomatik PDF referansları

Durum: Kabul edildi

## Bağlam

HTML doğrulamaları, Chromium'un sayfa kırılımlarını, yazı tiplerini ve gerçek A4 çıktısındaki yerleşim kaymalarını ölçmez.

## Karar

Otomatik baskı provası, `04 §14` örneğini doğrudan dokümandan ve P3-T20 formunu mevcut E2E fixture'ından okur. Paketlenmiş alan eklentileri ve normal baskı modeli sabit zamanlı sentetik cevapları işler. Test imajı üretim renderer'ının Chromium, Poppler ve yazı tiplerini kullanır. Test konteyneri ağsızdır ve yalnız sentetik baskı girdisini alır.

Her A4 sayfası 120 DPI görüntülenir. Sayfa sayısı ile piksel boyutları eşleşmelidir. YIQ renk farkı düşük seviyedeki kenar yumuşatma farklarını tolere eder. Farklı piksel oranı sayfa başına %0,1'i aşamaz. `pnpm test:visual` yalnız `test-results/pdf-visual` dizinine üretilen PDF ve PNG'leri yazar. Başlangıç PNG'leri kod incelemesinde sürümlenir.

## Sonuçlar

CI otomatik baskı setini doğrular ve PDF ile sayfa görüntülerini inceleme için saklar. Tasarlanmış, overlay ve RTL belgeleri P4-T12 kapsamındadır.
