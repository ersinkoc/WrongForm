# ADR 0687 — İzinli toplama alanındaki uyumsuz işlemi bir kez düzelt

Durum: Kabul edildi

## Bağlam

Şema doğrulamasını geçen bir model planı, izinli bir alanda uyumsuz bir ölçü, boyut veya filtre değeri kullanabilir. Bu durum SQL başlamadan önce alan kataloğu veya filtre derleyicisinde yakalanır.

## Karar

Tamamlanmış ilk planın bütün başvuruları güncel katalogda varsa derleyicinin alan ve işlem hatası ADR 0656'daki tek düzeltme hakkını kullanabilir. Düzeltme sabit tür yönergesi ve önceki güvenli bağlamla yapılır. Yetki, yayın ve katalog yeniden doğrulanır. Katalog dışı başvuru, sağlayıcı, SQL ve açıklama hatası yeniden denenmez.

## Sonuçlar

İkinci plan aynı derleyici ve gizlilik denetiminden geçer. Düzeltme isteği önceki planı, hata verisini, SQL'i veya ham yanıtı taşımaz.
