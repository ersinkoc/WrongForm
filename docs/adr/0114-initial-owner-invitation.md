# 0114 — İlk kuruluş sahibinin daveti

Durum: Kabul edildi

## Bağlam

Kuruluş oluşturma mevcut bir hesap kimliği istiyordu. Faz 1 tarayıcı kabul ölçütü ilk sahibin e-postayla davetini de gerektirir.

## Karar

- Platform yöneticisi mevcut aktif hesabı seçebilir veya ilk sahibi e-posta ile davet edebilir.
- E-posta dalı etkin bildirim ve magic link sağlayıcısı ister. İlk sahip üyeliği, davet olayı ve şifreli teslim kaydı kuruluşla aynı transaction'da yazılır.
- Platform yöneticisi ilk sahip kabul etmeden önce aynı hesabın güncel adresine yeni bağlantı gönderebilir. Yeniden gönderim tenant kilidini kabul akışıyla paylaşır ve önceki bağlantıyı geçersiz kılar.
- Davet kabulü mevcut tenant davet ucunu kullanır. Üyenin oturum açması ve tenant seçimi ayrı işlemlerdir.

## Sonuçlar

Davet edilen sahip kabulden önce tenant yetkisi alamaz. Var olan hesap kimliği sözleşmesi ve idempotent tekrarları kullanımdadır.
