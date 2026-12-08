# ADR 0795 — Üye e-postasında onay kimliği

Durum: Kabul edildi

## Bağlam

Dış onay bağlantısı tek göreve verilen bir yetkidir. Üyeye gönderilen bağlantı mevcut oturumu, kuruluş üyeliğini ve görev kapsamını doğrulayan karar alanını açar. Faz 6 tasarımında hesaplı kullanıcıya da oturumsuz karar verme seçeneği yer alıyor.

## Karar

Kuruluş üyesinin e-posta bağlantısından karar vermesi, etkin oturum, güncel kuruluş üyeliği ve açık göreve yetki gerektirir. Kurulum sahibi bu mevcut kimlik doğrulama yolunu seçti.

## Sonuçlar

Üye bağlantısı doğru görev sayfasını açar. Dış onaycının göreve özgü tek kullanımlık bağlantısı mevcut kurallarını izler.
