# ADR 0905 — Kişisel veri silme isteğinde saklama kilidini koru

Durum: Kabul edildi

## Bağlam

Bir silme isteğinin kapsamı onaydan işçi çalışmasına kadar değişebilir. Form ve gönderi kilidi tüm ilgili hedefleri korumalıdır.

## Karar

Onay işlemi, güncel kapsamın hedeflerinde açık kilit arar. Ret halinde geçici hedef değişiklikleri geri alınır ve denetim kaydı tutulur. İşçi her aşamadan önce tekrar denetler. Geç gelen kilit isteği durdurur ve yeniden onay mümkün kalır.

## Sonuçlar

Kilitli isteğin kapsamı kısmen uygulanmaz. Yarıda bekleyen iş ilerleme kaydını saklar.
