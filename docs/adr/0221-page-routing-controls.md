# 0221 — Sayfa görünürlüğü ve dallanma denetimleri

Durum: Kabul edildi

## Bağlam

Düzenleyici önizlemesi sayfa görünürlüğünü ve dalları ortak motorla çalıştırıyor. Formu tasarlayan kişi bu ayarları sayfa dialogundan yönetebilmeli.

## Karar

- Sayfa ayarlarında İçerik ve Akış sekmeleri açılır. Akışta görünürlük ifadesi ve sırayla değerlendirilen dallar ayrı denetimlerdir.
- Dalın hedefi sayfa başlığı veya gönderimdir. Kural listesinde ekleme, kaldırma ve klavyeyle yer değiştirme bulunur. Eşleşme yoksa motor sonraki görünür sayfaya geçer.
- WFX editörü ortak renklendirme ve referans menüsünü kullanır. Kaydetmeden önce motor, bu sayfa için değişen ifadelerin boolean döndürmesini kontrol eder.
- Akış ayarları tek geri alınabilir taslak işlemiyle kaydolur. Dialog açıkken eşzamanlı akış ayarı değişirse mevcut taslağın üstüne yazılmaz.

## Sonuçlar

Var olan sayfa kimlikleri ve motor gezinme sözleşmesi korunur. Tasarımcı dalları Önizleme içindeki deneme akışında doğrular.
