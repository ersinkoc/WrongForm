# ADR 0252 — Aynı tekrar örneğinde benzersiz cevap

Durum: Kabul edildi

## Bağlam

Tekrarlanan satırlara girilen kod ve adların aynı grupta bir kez kullanılmasını form tasarımcısı ayarlar.

## Karar

Doğrulama bağlamı aynı alanın diğer etkin kardeş satırlardaki değerlerini gerektiğinde okur. İç içe tekrarlar yalnız aynı ebeveyn satırdaki grubu kullanır. Gizli ve devre dışı cevaplar karşılaştırmaya girmez. Metin için harf duyarlılığı düzenlenebilir, sayılar doğrudan karşılaştırılır.

Kural katkısı tekrar kapsamını bildirir. Inspector bu kuralı uygun alana sunar. Yayın denetimi tekrar dışındaki kurala alan yolu ile işaret eder.

Önizleme gezinme düğmeleri odağı tıklama tamamlanana kadar taşımayı bekletir. Odak kaybında açılan doğrulama mesajı düğmeyi hareket ettirse de aynı tıklama işlemi etkinleştirir. Bkz. [W3C Pointer Events](https://www.w3.org/TR/pointerevents3/#compatibility-mapping-with-mouse-events).

## Sonuçlar

Kural, kaydırma sırasında karşılaştırma çalıştırmaz. Form denetimi istemci ve sunucuda aynı bağlamı kullanır.
