# 0183 — Alan genişliğini tuvalde değiştir

Durum: Kabul edildi

## Bağlam

Alan genişliği genel ayarlarda düzenlenebiliyor. Masaüstü ızgarasında sonucu sürükleme sırasında görmek daha hızlı düzenleme sağlar.

## Karar

- On iki kolonlu ızgarada seçili kök kartın genişlik tutamacı işaretçi ve klavyeyle çalışır. Genişlik 1–12 kolon arasında tutulur.
- Sürükleme geçici bir tasarım yerleşimi kullanır. Bırakma en son genişliği tek `node.set layout.span` işlemi olarak gönderir. Escape ve işaretçi iptali eski genişliğe döner.
- Dar ızgara mevcut ayar seçicisini kullanır. Önizleme ve salt okunur görünüm genişlik tutamacı göstermez.

## Sonuçlar

Tasarımda görülen yeniden akış aynı renderer ızgarasıyla hesaplanır. Kaydedilen genişlik geri alınır.
