# 0167 — Paletten tuvale alan ekleme

Durum: Kabul edildi

## Bağlam

Palet düğmesi alanı etkin sayfanın sonuna ekler. Tasarım sırasında alanın sırasını ekleme anında seçmek de gerekir.

## Karar

Masaüstü palet tutamaçları ve tasarım tuvali aynı DragKit sağlayıcısını kullanır. Palet öğesi kartın üzerine bırakıldığında yeni alan karttan önce, sayfanın boş alanına bırakıldığında sayfanın sonuna eklenir. Geçerli hedef vurgulanır. Boşluk, ok tuşları ve Escape mevcut sıralama davranışına uyar.

Paletin ekleme düğmesi ve mobil dialogdaki dokunarak ekleme aynı son konuma ekleme davranışını kullanır. Ekleme tek bir `node.insert` işlemi üretir ve yeni alan seçilir.

## Sonuçlar

Etkin sayfanın kökü desteklenir. Alt gruplara ve sayfalar arası bırakma P2-T08 kapsamında kalır.
