# ADR 0469 — Taslağa devam düğmesini alan doğrulamasından ayır

Durum: Kabul edildi

## Bağlam

Mobil formda açık adres alanından taslağa devam düğmesine basıldığında alan doğrulaması açıldı. Düğme basma ve kaldırma arasında 92 piksel aşağı kaydı, iletişim penceresi açılmadı.

## Karar

Otomatik kayıt durumu, yeniden deneme ve devam düğmesi doldurma alanlarının üstünde görünür. Durum metni sığmadığında sol tarafta sarar ve sağdaki düğme üst hizasını korur.

## Sonuçlar

Dolduran, eksik bir alan odaktayken ilk tıklamada taslak devam penceresini açar. Tarayıcı provası devam bağlantısını yeni mobil oturumda kullanır.
