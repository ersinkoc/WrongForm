# ADR 0460 — Doğrulanmış alıcıya düzeltme isteği

Durum: Kabul edildi

## Bağlam

Ekip isteği, özgün yanıtın geri dönüş adresine düzenleme hakkı verir. Alındı penceresi, e-posta teslimi ve ekip tarafından seçilen alanlar ayrı kapsamlara sahiptir.

## Karar

Düzeltme isteği ayrı tenant kaydıdır. Özgün yanıtın doğrulanmış e-postası kullanılır. İstek yedi gün geçerlidir ve not ile düzenlenebilir üst düzey anahtarları saklar. Tüm düzenlenebilir alanlar `null` ile seçilir. Tekrarlanan aynı oluşturma anahtarı aynı isteği döndürür.

Kanıt HMAC ile tenant, yanıt ve istek kimliğinden türetilir. Veritabanı özeti saklar. Teslim olayı yalnız istek kimliği taşır. Tüketici aynı açık isteği ve etkin tenantı her teslimde yeniden bulur. Türkçe veya İngilizce e-posta yalnız düzenleme bağlantısını taşır ve not editörde gösterilir. Tekrarda aynı bağlantı üretilir. Mevcut taşıyıcı hatası kuyrukta yeniden denenir.

Katılımcı kaydında özgün yayın, doğrulanmış değerler ve ekler korunur. Alan seçilen isteklerde kapsam dışındaki doğrudan ve türetilmiş değişiklikler reddedilir. Tüm alanları kapsayan istekte türetilmiş değerler yayın kurallarıyla güncellenir. Başarılı değişiklik isteği ve yanıtı aynı işlemde günceller ve geçmişe istek kimliğini yazar. Başarılı kayıttan sonra aynı istek kapanır. Alındı kanıtı kendi süresiyle çalışır.

## Sonuçlar

Doğrulanmış adres olmayan yanıta düzeltme bağlantısı yollanamaz. Yönetim yanıtı, teslim ve geçmiş olayları alıcı, not veya açık kanıt taşımaz. Düzeltme kaydı ve tamamlanma zamanı saklanır.
