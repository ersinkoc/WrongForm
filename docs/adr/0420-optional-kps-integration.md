# ADR 0420 — İsteğe bağlı yetkili KPS bağlantısı

Durum: İlke kabul edildi, yetkili servis sözleşmesi bekleniyor

## Bağlam

NVİ, eski genel doğrulama web servislerinin kapanış tarihini 30 Eylül 2025 olarak duyurdu. KPS veri paylaşımı yetkili kurumlar ve paylaşım taahhüdüyle sınırlıdır. [NVİ servis duyurusu](https://tckimlik.nvi.gov.tr/Home?v=1.0.24), [KPS açıklaması](https://www.nvi.gov.tr/kps), [NVİ veri paylaşımı aydınlatması](https://www.nvi.gov.tr/kvkk-aydinlatma-metni).

## Karar

Varsayılan TCKN kuralı yerel kalır. İsteğe bağlı uzak kural ancak kurulum yöneticisi yetkili kuruluş için KPS bağlantısını ve gizli erişim bilgilerini tanımlarsa kullanılabilir. Kural başına formda açık seçim gerekir. Kullanılan kurum servisinin sözleşmesi ve zorunlu alanları uygulamadan önce doğrulanır.

Yetkilendirilmiş sunucu erişimi yalnız doğrulama için gerekli alanları iletir. Yanıt form motoruna geçerli/geçersiz olarak döner. Ham istek, kimlik numarası ve servis cevabı log veya kalıcı doğrulama önbelleğine yazılmaz. Genel ekranlar, eski genel web servisleri ve kullanıcı tarafından girilen hedefler kullanılmaz.

## Sonuçlar

3 Aralık 2026'da yalnız yetkili kuruluşların isteğe bağlı KPS bağlantısına onay verildi. Kuruma tahsis edilen teknik sözleşme mevcut değildir. Yetkili bağlantı sözleşmesi ve sentetik test erişimi sağlandığında uzak kural uygulanabilir. Mevcut yerel TCKN kuralı çalışmaya devam eder.
