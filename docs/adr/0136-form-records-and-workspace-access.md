# 0136 — Form kayıtları ve çalışma alanı erişimi

Durum: Kabul edildi

## Bağlam

Form kayıtları çalışma alanına ve tenant'a bağlıdır. İlk taslak şema boş olarak, içe aktarımla veya şablondan oluşturulabilir.

## Karar

- Form işlemi aktif tenant'ı paylaşımlı kilitle okur ve aynı transaction'da geçerli izinleri çözer. Tenant yönetimi rol, grant ve çalışma alanı değişikliklerini aynı tenant satırında serileştirir.
- Liste sorgusu yetkili çalışma alanlarını sayfalamadan önce filtreler. Taşıma iki çalışma alanında düzenleme izni ister. Arşivleme, çalışma alanındaki silinmemiş formları denetler.
- Tenant içi referanslar bileşik yabancı anahtarla korunur. Sistem şablonu küresel ve salt okunurdur.
- Oluşturma başlıktan slug üretir. Tenant içinde çakışma olursa yeni form kimliğinin eki kullanılır. Kayıt meta verisinin ETag'i koşullu güncellemelerde kullanılır.

## Sonuçlar

Form kaydı ve ilk taslak aynı transaction'da oluşur. Düzenleme geçmişi ve yayın, taslağı aynı form kaydı üzerinden okur.
