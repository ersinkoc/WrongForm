# ADR 0336 — Doldurma başlığını ilk HTML'de göster

Durum: Kabul edildi

## Bağlam

Form başlığı ilk gerçek içeriktir. Anonim oturum ve alan modülleri açılana kadar bu başlığı oluşturmak için gereken veri zaten sunucudadır.

## Karar

Açık form belgesi yayımdaki başlığı banner içinde HTML olarak taşır. Açılış durumu form kabuğunda görünür. React, alanları yükleyince aynı başlık belge içinde kalır. Dil seçici, hazır olduğunda başlıktaki ayrılmış alanda görünür. Tema ve yazı yönü belge kökünden uygulanır.

Onay bekleyen e-posta devam belgesi eski onay kabuğunu sürdürür. Hata, açılmaya çalışılan form başlığının altında duyurulur.

## Sonuçlar

Dolduran, belge geldiğinde form kimliğini görür. Başlık açılıştan sonra yerinde kalır ve alanlar kendi doğrulanmış modülleriyle açılır.
