# ADR 0765 — Yanıt takip bağlantısı

Durum: Kabul edildi

## Bağlam

Formu dolduran kişi makbuzdan yanıtın güncel durumuna ulaşabilmeli. Takip akış yayınında isteğe bağlıdır.

## Karar

Gönderim, aynı formun yayımlanmış ve takip açılmış akışı varsa HMAC anahtarının özetini saklar. Anahtar kurulum, kuruluş, yanıt ve oturuma bağlıdır. Aynı anahtarla gönderimin tekrarı aynı bağlantıyı verir. Kamu ucu yetkili alan adı kapsamı ile birlikte özeti doğrular ve yanıt numarasını, tarihini ve güncel durum etiketini döndürür.

## Sonuçlar

Daha önce gönderilen yanıtlara takip bağlantısı üretilmez. Son takipli yayın kapatılınca takip ucu bağlantıyı açmaz. Arşivlenmiş form ve silinmiş ya da anonimleştirilmiş yanıt açılmaz. Takip anahtarı kişisel alanlar ve üye kimlikleri vermez.
