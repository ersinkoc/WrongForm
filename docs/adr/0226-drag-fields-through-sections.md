# 0226 — Tuvalde bölümlere sürükle ve sırala

Durum: Kabul edildi

## Bağlam

Tuvalde bir alanı mevcut bölümün içine veya dışına taşımak için ebeveyn ve sıra aynı işlemde belirlenmeli.

## Karar

- Bölümün sonunda belirgin bir bırakma hedefi vardır. Alan veya palet öğesi buraya bırakılırsa bölümün sonuna yerleşir. Belirli bir kartın üzerine bırakma kartın ebeveynindeki sırayı kullanır. Bölüm kartının sıralama hedefi başlığıyla sınırlıdır.
- Bölüm içindeki kartlar kendi yerleşim tutamaçlarıyla sıralanır, genişletilir, sayfa köküne veya başka sayfanın şeridine taşınır. Tuvalin altındaki hedef bölümlerden alan çıkarır ve sayfa sonuna ekler.
- DragKit işaretçi ve klavye hedeflerini ortak yerleşim hesabına verir. Silinmiş hedef ve döngü üreten ebeveyn seçimi işlem üretmez.
- Her kaydedilen bırakma mevcut `node.move` veya `node.insert` işlemiyle tek geçmiş adımına dönüşür. Ebeveyn değiştiğinde odak taşınan karta döner.

## Sonuçlar

Kural referansları ve alan kimlikleri korunur. İstemci ve sunucu var olan alt ağaç ve eşzamanlı işlem denetimlerini kullanır.
