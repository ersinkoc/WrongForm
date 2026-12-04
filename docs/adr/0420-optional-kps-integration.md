# ADR 0420 — İsteğe bağlı yetkili KPS bağlantısı

Durum: Kabul edildi. Uzak bağlantı ertelendi.

## Bağlam

NVİ, eski genel doğrulama web servislerinin kapanış tarihini 30 Eylül 2025 olarak duyurdu. KPS veri paylaşımı yetkili kurumlar ve paylaşım taahhüdüyle sınırlıdır. [NVİ servis duyurusu](https://tckimlik.nvi.gov.tr/Home?v=1.0.24), [KPS açıklaması](https://www.nvi.gov.tr/kps), [NVİ veri paylaşımı aydınlatması](https://www.nvi.gov.tr/kvkk-aydinlatma-metni).

## Karar

Faz 3 yalnız yerel TCKN biçim ve kontrol hanesi doğrulamasıyla kapanır. İsteğe bağlı KPS bağlantısı faz kapsamından çıkarılır ve yetkili kurumun teknik sözleşmesi ile sentetik test erişimi sağlanana kadar ertelenir.

İleride uzak kural için kurulum yöneticisi yetkili kuruluşun bağlantısını ve gizli erişim bilgilerini tanımlar. Formda kural başına açık seçim gerekir. Kullanılacak kurum servisinin sözleşmesi ve zorunlu alanları uygulamadan önce doğrulanır.

Yetkilendirilmiş sunucu erişimi yalnız doğrulama için gerekli alanları iletir. Yanıt form motoruna geçerli/geçersiz olarak döner. Ham istek, kimlik numarası ve servis cevabı log veya kalıcı doğrulama önbelleğine yazılmaz. Genel ekranlar, eski genel web servisleri ve kullanıcı tarafından girilen hedefler kullanılmaz.

## Sonuçlar

3 Aralık 2026'da yalnız yetkili kuruluşların isteğe bağlı KPS bağlantısına ilke onayı verildi. Teknik sözleşme bulunmadığından 4 Aralık 2026'da bağlantı ertelendi. Yerel kontrol sayının biçimini doğrular. Bir kişiye ait olduğunu doğrulamak ayrı bir yetkili servis işlemidir.
