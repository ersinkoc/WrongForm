# 0104 — Platform plan ve tenant ekranları

Durum: Kabul edildi

## Bağlam

Platform yöneticisi plan sınırlarını ve tenant yaşam döngüsünü tarayıcıdan yönetir. Tenant açma sözleşmesi var olan aktif sahip hesabını kullanır.

## Karar

Yönetim ekranları mevcut platform uçlarını kullanır. Yeni tenant formu hesap kimliği ister. Yönetim özeti oturumdaki kullanıcının kendi kimliğini gösterir. Boş kota alanı `null`, sıfır sayısal sınır olarak gönderilir. Oluşturma tekrar anahtarı ve düzenleme revizyonu mevcut form ve SDK bileşenleriyle taşınır.

## Sonuçlar

Platform işlemleri doğrulanmış MFA oturumu ile çalışır. Tarayıcı kendi hesabının profilinden kimliği alır. Düzenleme sırasında eşzamanlı değişiklikler sunucu tarafından korunur.
