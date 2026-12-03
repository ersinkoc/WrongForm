# ADR 0366 — Yanıt ve dosya sahipliğini birlikte kaydet

Durum: Kabul edildi

## Bağlam

Kabul edilen yanıt form sırasında tek yer kaplar. Yayımlanmış bağlantının ve kimlik sınırlarının eşzamanlı gönderimlerde geçerli kalması gerekir.

## Karar

Form satırı yazımlar arasında ortak kilittir. Aynı işlemde doğrulanmış kimliğin HMAC özeti, oturum sınırı, sıra sayacı ve bağlantı kotası kontrol edilir. Kimlik özeti tenant, form ve kanala bağlıdır. Doğrulanmış adres, ilk cevap e-postasından ayrı değerlendirilir.

Kanonik yanıtın dosyası ilk oturum ve tam alan yoluyla eşleşir. Dosya temiz veya karantinada ve aktarımı tamamlanmış olmalıdır. Tür, ad ve uzunluk saklanan değerlerle eşleştirilir. Dar PostgreSQL fonksiyonu yalnız aynı tenant ve oturumdan yeni yanıta sahiplik aktarır. İlk oturum bağı korunur ve dosyanın taslak süresi sona erer.

`submission.beforeSave` veto, etiket ve ek metadata sağlar. Kanonik cevapları düzenleme `submission.beforeValidate` yoluyla yapılır. Yanıt, dosya sahipliği, zaman çizelgesi ve `submission.created` outbox olayı tek veritabanı işleminde kalıcı olur.

## Sonuçlar

İşlem geri alınınca sayaç ve bağlantı kullanımı geri döner. Başka oturumun dosyası veya doğrulaması gönderime bağlanamaz.
