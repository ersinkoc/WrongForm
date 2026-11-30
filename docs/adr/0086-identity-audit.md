# 0086 — Kimlik denetim kaydı

Durum: Kabul edildi

## Bağlam

Birincil giriş ve ikinci faktör, oturum oluşturur veya oturum token'ını yeniler. Yönetim kimliği değişikliklerinden önce seçili bir tenant bulunmayabilir.

## Karar

Kimlik servisi mevcut append-only tablonun platform bölümüne yazar. Sıra numarası platform sayacından aynı SQL ifadesinde artırılır. Başarılı kimlik ve oturum geçişleri, denetim satırıyla aynı transaction'da sonuçlanır. Başarısız doğrulama kaydı, istemciye hata dönülmeden önce kimlik durumu değişmeden saklanır.

Kayıt aktör türü ve dahili kimlikleri, eylemi ve sınırlı olay verisini taşır. Kimlik bilgisi, iletişim bilgisi, ham istek adresi veya paylaşılan sır saklanmaz. Sistemin kimliğini doğrulayamadığı kişiler tek bir aktör türüyle gösterilir.

## Sonuçlar

Eşzamanlı kimlik işlemleri platform kapsamında tekil ve artan sıra numarası alır. Audit yazımı başarısızsa başarılı oturum geçişi de geri alınır.
