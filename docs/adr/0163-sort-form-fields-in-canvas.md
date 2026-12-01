# 0163 — Tasarım tuvalinde alan sıralama

Durum: Kabul edildi

## Bağlam

Form tasarımında alan kartları seçilebilir. Bir sayfanın kökündeki kartların sırası, ekleme sırasına bağlı kalıyor.

## Karar

Tasarım kipinde, sayfanın kökünde en az iki kart varsa `@oxog/dragkit` grid bağlamı kurulur. Kartın sürükleme düğmesi işaretçi ile alınabilir. Klavyede Boşluk veya Enter ile alınır, oklarla hedef seçilir, Boşluk veya Enter ile bırakılır. Escape iptal eder. Hedef kart tuval üzerinde gösterilir.

Kaynak ve hedef bırakma anındaki sayfada bulunuyorsa tek bir `node.move` işlemi gönderilir. Kaynak hedefin önündeyse hedefin arkasına, diğer yönde hedefin önüne yerleşir. Geri alma ve canlı eşitleme mevcut taslak geçmişini kullanır.

## Sonuçlar

Kart seçimi ve taşıma ayrı düğmelerle çalışır. Salt okunur taslak ve doldurma önizlemesi taşıma düğmelerini içermez. Alt gruplara, paletten tuvale ve sayfalar arası bırakma P2-T08 kapsamında kalır.
