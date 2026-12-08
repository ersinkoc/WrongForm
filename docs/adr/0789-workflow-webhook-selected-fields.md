# ADR 0789 — Akış webhookunda seçilen alanlar

Durum: Kabul edildi

## Bağlam

Kayıtlı webhook hedefi, akışta açıkça seçilen birkaç form alanını alabilmelidir.

## Karar

Tasarımcı yalnız hassas olmayan, dosya olmayan tekil alanları seçer. İlk veri dilimi doğrudan alan başvurusu alır. İş kaynak yanıt içerik revizyonuna bağlanır. Teslim öncesi özgün ve güncel yayın aynı alan kapsamını yeniden doğrular. Yalnız JSON skalerleri ve boş değerler kullanılır.

## Sonuçlar

Alan işaretlenirse, yayından kaldırılırsa veya yanıt değişirse eski iş veri göndermez. Alan değerleri kalıcı webhook isteğine veya olaya yazılmaz. Alan seçilmezse mevcut yanıt kimliği davranışı kullanılır.
