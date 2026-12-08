# ADR 0900 — Saklama kilidini kuruluş ve kaynak kapsamında tut

Durum: Kabul edildi

## Bağlam

Saklama kilidi form veya tek bir gönderi için oluşturulabilir. Bırakılan kilidin geçmişi kaynak yaşam döngüsünden sonra da korunmalıdır.

## Karar

Kuruluş kapsamındaki tablo bir açık hedef kaydına izin verir. Oluşturma hedefin aynı kuruluşta varlığını doğrular. Uygulama yalnız yeni kilit yazar ve açık kilidi bir kez aktör ve zamanla bırakır. Kayıtlar tenant RLS ile izole edilir.

## Sonuçlar

Bırakma geçmişi taşınabilir ve düzenlenemez. Silme işlemlerinin kilit denetimi ayrı hizmet adımında bağlanır.
