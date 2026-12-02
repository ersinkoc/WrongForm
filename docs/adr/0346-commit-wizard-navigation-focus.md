# ADR 0346 — Sihirbaz odağını React güncellemesiyle taşı

Durum: Kabul edildi

## Bağlam

Yeni adım ekranda görünürken ayrı animasyon karesi henüz odağı taşımamış olabilir. Hızlı Tab bu aralıkta bir sonraki alanı atlayabilir.

## Karar

Geçiş, geri dönüş ve doğrulama hatasında odak hedefi React durumunda taşınır. Yeni DOM işlendiğinde aynı güncellemenin `useLayoutEffect` aşaması paneli, özet başlığını veya ilk hatalı alanı odaklar. Animasyon karesi beklenmez.

## Sonuçlar

Yeni adım görünür olduğunda klavye de aynı adımdadır. Tarayıcı deneyi geciktirilmiş animasyon kareleriyle hızlı Enter ve Tab sırasını sınar.
