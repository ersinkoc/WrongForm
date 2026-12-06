# ADR 0516 — Tasarlanmış PDF içinde eklenti öğesi yürütme

Durum: Kabul edildi

## Bağlam

Bir tasarlanmış blok, PDF öğesi katkısına tam adıyla başvurabilir. Katkı asenkron HTML üretebilir.

## Karar

HTML oluşturucu, görünür öğeleri belge sırasıyla çözer. Çağıranın öğe çözümleyicisine tam ad, blok props değeri ve basılabilir satır kapsamı aktarılır. Dönen HTML parçası en fazla 250.000 karakterdir ve çevrimdışı PDF girdisinin aynı toplam sınırına tabidir. Çözümleyici veya öğe yoksa üretim hatası döner.

## Sonuçlar

Tekrarların ve koşulların davranışı korunur. Sunucu öğe çözümleyicisi tenantın yetkili kayıtlarını ve vld props denetimini uygular.
