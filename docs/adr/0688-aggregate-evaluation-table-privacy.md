# ADR 0688 — Toplama gizlilik ölçümünde sonuç tablosunun sınırı

Durum: Kabul edildi

## Bağlam

Toplama değerlendirmesi bastırılan grubun etiketini ikinci model isteğinde arıyordu. Plan düzeltmesi varsa ikinci istek izinli alan kataloğudur. Etiket katalogda görünür ve gerçek açıklama isteği üçüncü sırada kalır.

## Karar

Ham veri işaretleri tüm sağlayıcı isteklerinde aranır. Bastırılmış grup işareti, sağlayıcıya gönderilen yapılandırılmış yanıt bağlamındaki `table` alanına bakılarak ölçülür. Plan, düzeltme ve soru metni aynı grup adını taşıyabilir.

## Sonuçlar

Gizlilik ölçümü çağrı sırasına bağlı kalmadan her açıklama tablosunu denetler. Önceki raporlar eski ölçümle üretilen gözlemler olarak saklanır.
