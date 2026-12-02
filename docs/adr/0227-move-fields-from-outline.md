# 0227 — Anahattan form alanı taşıma

Durum: Kabul edildi

## Bağlam

Uzun bir formda alanı bulmak ve başka bir bölüme taşımak için tuvalin tamamını kaydırmak gerekir.

## Karar

- Anahat, sayfanın köklerini ve bölümlerin çocuklarını iç içe listeler. Masaüstünde düzenleme yetkisi olan kullanıcı satırın tutamacını işaretçi veya klavyeyle alır. Satır bırakma hedefidir, bölüm ve sayfa sonu ayrı hedeflerdir.
- Anahat ve tuval aynı yerleşim işlemini kullanır. Hedef geçerliyse tek `node.move` kaydedilir. Anahat içinde taşınan alan seçilir ve odak satırın taşıma tutamacında kalır. İptal ve geçersiz hedef geçmiş oluşturmaz.
- `Alt+↑/↓`, anahat ve tuvalde odaklanan tek seçili alanı aynı ebeveyn içinde bir sıra kaydırır. Metin düzenlerken ve aktif sürüklemede çalışmaz.

## Sonuçlar

Form şeması ve işlem geçmişi normal kart hareketiyle aynı kalır. Klavyeyle gezinme ve alan seçme sürükleme tutamacından bağımsızdır.
