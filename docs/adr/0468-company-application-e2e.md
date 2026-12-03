# ADR 0468 — Çıkış senaryosunu iş başvurusu formuyla doğrula

Durum: Kabul edildi

## Bağlam

Çıkış provası, dört sayfalı bir iş başvurusunun yayımdan dışa aktarmaya kadar olan akışını sınar. Formun yayını, doldurma ve teslim bölümleri ayrı doğrulanabilir.

## Karar

Test formu normal içe aktarma ve yayımlama uçlarını kullanır. İletişim, deneyim, adres ve CV, son olarak aydınlatma ve açık rıza sayfaları bulunur. Deneyimsiz aday ikinci sayfayı geçer. İletişim adresi doğrulanır ve taslak e-postadan devam edebilir. Kimlik alanı yerel biçim ve kontrol basamağı kullanır. Prova e-postaları ve cevapları sentetiktir.

Masaüstü ve mobil akışlardan sonra gelen kutusu filtresi, webhook teslimi, alındı ve XLSX indirme birlikte sınanır.

## Sonuçlar

Çıkış kapısı tüm önkoşulları ve on başarılı tam koşuyu gerektirir. Ara görevler kendi bileşen hatalarını ayrı gösterir.
