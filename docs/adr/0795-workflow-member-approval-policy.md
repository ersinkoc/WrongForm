# ADR 0795 — Üye e-postasında onay kimliği

Durum: Önerildi

## Bağlam

Dış onay bağlantısı tek göreve verilen bir yetkidir. Üyeye gönderilen bağlantı mevcut oturumu, kuruluş üyeliğini ve görev kapsamını doğrulayan karar alanını açar. Faz 6 tasarımında hesaplı kullanıcıya da oturumsuz karar verme seçeneği yer alıyor.

## Karar

Kuruluş üyesinin e-posta bağlantısından karar vermesinde hangi kimlik kanıtının gerekeceği kurulum sahibinin kararına bağlıdır.

1. Üye bağlantısı oturum ve güncel üyelik denetimini her zaman kullanır.
2. Kuruluş yöneticisi isterse belirli üye onayları için kısa ömürlü tek kullanımlık bağlantıya izin verir. Seçenek varsayılan kapalıdır.

## Sonuçlar

Karar verilene kadar üye bağlantıları mevcut oturumlu görev sayfasını kullanır. Dış onaycıya yayımlanmış adreste tek görev bağlantısı gönderilir.
