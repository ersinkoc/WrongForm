# 0184 — Alanı sayfalar arasında taşı

Durum: Kabul edildi

## Bağlam

Sayfa şeridi görünür ve alanlar tuvalde sıralanabiliyor. Çok sayfalı bir form düzenlerken bir alanı başka sayfaya taşımak için kopyalama ve silme gerekmez.

## Karar

- Tuvaldeki kök kart, işaretçi veya klavyeyle şeritte başka bir sayfanın üzerine bırakılır.
- Bırakma kartı hedef sayfanın sonuna tek `node.move` ile ekler. Düzenleyici hedef sayfayı açar ve taşınan karta odaklanır.
- Sayfa sıralama ve paletten sürükleme mevcut hedeflerini korur. Aynı sayfaya bırakma ve Escape işlem oluşturmaz.

## Sonuçlar

Alan kimliği, veri anahtarı, yerleşim ve kurallar taşımadan etkilenmez. Geri alma alanı önceki yuvaya döndürür.
