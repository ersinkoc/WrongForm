# ADR 0775 — Uygulama içi görev bildirim tercihi

Durum: Kabul edildi

## Bağlam

Bir hesap görev bildirimlerini kendi kuruluşlarında açıp kapatabilmelidir.

## Karar

- Hesap sahibi bildirim menüsünden uygulama kanalını yönetir. Varsayılan açık ve hesap düzeyindedir.
- Bildirim işi etkin, uygun kurul üyesinin uygulama kanalını ekleme sırasında denetler. Geçmiş bildirimler okunabilir.
- Hesap tercihi yalnız kendi oturumuyla güncellenir. Veri tabanı işçisi kuruluş sınırındaki uygun üyenin uygulama kanalı kararını okur.

## Sonuçlar

Tercih kuruluş değiştirilince geçerliliğini korur. Görev ataması bildirim ayarından bağımsızdır.
