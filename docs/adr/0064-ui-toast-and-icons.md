# 0064 — Bildirimler ve SVG ikon dışa aktarımları

Durum: Kabul edildi

## Bağlam

Uygulamalar kısa işlem bildirimleri ile ortak SVG ikonlarına ihtiyaç duyar. Bildirim odağı ve ekran okuyucu eylemleri Radix davranışlarına uymalıdır.

## Karar

Radix Toast parçalarını temalı bir Viewport ile yayımla. Bildirim içeriği, kapama ve eylem etiketleri tüketiciden gelir. İkonları ayrı ESM isimleriyle sun ve isteğe bağlı SVG başlığı bağla.

## Sonuçlar

Bildirimler klavye ile erişilebilir ve tenant renklerini kullanır. Tüketici bir ikon aldığında paketleyici diğer ikonları ayıklayabilir.
