export type GuideLocale = 'en' | 'tr'
type Localized<Value> = Readonly<Record<GuideLocale, Value>>
export type GuideTarget = `#${string}` | './api.html' | './sdk.html' | './components.html' | './wfx.html' | `repo:${string}`

export interface GuideSection {
  readonly id: string
  readonly title: Localized<string>
  readonly paragraphs?: Localized<readonly string[]>
  readonly steps?: Localized<readonly string[]>
  readonly code?: string
  readonly links?: readonly { readonly target: GuideTarget; readonly label: Localized<string> }[]
}

export interface Guide {
  readonly id: string
  readonly title: Localized<string>
  readonly summary: Localized<string>
  readonly sections: readonly GuideSection[]
}

function text<Value>(en: Value, tr: Value): Localized<Value> { return { en, tr } }
function link(target: GuideTarget, en: string, tr: string) { return { target, label: text(en, tr) } }

export const guides: readonly Guide[] = [
  {
    id: 'getting-started', title: text('Getting started', 'Başlangıç'),
    summary: text('Set up your installation, sign in, and publish your first form.', 'Kurulumu tamamlayın, oturum açın ve ilk formunuzu yayımlayın.'),
    sections: [
      {
        id: 'install', title: text('Start the installation', 'Kurulumu başlatın'),
        paragraphs: text(
          ['Install Git and Docker with the Compose plugin. Run the following commands, then open http://localhost:3000/admin/ and enter the setup key that the last command shows.'],
          ['Git’i, Docker’ı ve Compose eklentisini kurun. Aşağıdaki komutları çalıştırın. Ardından http://localhost:3000/admin/ adresini açıp son komutun gösterdiği kurulum anahtarını girin.'],
        ),
        code: 'git clone https://github.com/ersinkoc/WrongForm.git\ncd WrongForm\necho "WRONGFORM_IMAGE=ghcr.io/ersinkoc/wrongform:1.0.0" >> deploy/.env\ndocker compose -f deploy/docker-compose.yml up -d --no-build --wait\ndocker compose -f deploy/docker-compose.yml exec -T app cat /var/lib/wrongform/setup-key',
        links: [link('#deployment', 'Deployment guide', 'Dağıtım rehberi')],
      },
      {
        id: 'sign-in', title: text('Sign in and open your workspace', 'Oturum açın ve çalışma alanınızı seçin'),
        steps: text(
          ['Create the platform administrator in the setup wizard. When prompted, scan the authenticator QR code, enter the current six-digit code, and store the recovery codes securely.', 'Use Platform administration to manage the installation. For form work, sign in through Organization sign-in and choose an organization where you have a membership.', 'Open Forms and create a draft in a workspace where you have permission to edit.'],
          ['Kurulum sihirbazında platform yöneticisini oluşturun. İstendiğinde doğrulama uygulamasıyla QR kodu tarayın, güncel altı haneli kodu girin ve kurtarma kodlarını güvenli bir yerde saklayın.', 'Kurulumu Platform yönetimi üzerinden yönetin. Formlarla çalışmak için Kuruluş girişi üzerinden oturum açın ve üyesi olduğunuz bir kuruluşu seçin.', 'Formlar ekranından düzenleme yetkiniz olan çalışma alanında bir taslak oluşturun.'],
        ),
        links: [link('#forms/create', 'Create your first form', 'İlk formunuzu oluşturun'), link('repo:README.md', 'Demo organization and sample data', 'Demo kuruluşu ve örnek veriler')],
      },
    ],
  },
  {
    id: 'forms', title: text('Build and publish forms', 'Form oluşturma ve yayımlama'),
    summary: text('Design a draft, preview the experience, and share a respondent link.', 'Taslağı tasarlayın, doldurma deneyimini önizleyin ve katılımcı bağlantısını paylaşın.'),
    sections: [
      {
        id: 'create', title: text('Create a draft', 'Taslak oluşturun'),
        steps: text(
          ['Create a form in your workspace and open its editor.', 'Add pages and fields. Set labels, required fields and stable data keys. Use repeating sections for lists of related items.', 'Preview editable fields, conditional branches and the mobile layout before publishing.'],
          ['Çalışma alanında bir form oluşturup düzenleyicisini açın.', 'Sayfaları ve alanları ekleyin. Etiketleri, zorunlu alanları ve veri anahtarlarını belirleyin. İlişkili öğe listeleri için tekrarlanan bölümler kullanın.', 'Yayımlamadan önce alanları, koşullu dalları ve mobil yerleşimi önizleyin.'],
        ),
      },
      {
        id: 'start-from', title: text('Choose a starting point', 'Başlangıç noktasını seçin'),
        steps: text(
          ['To start empty, choose “Blank form”. “Template gallery” shows the pages and fields of ready-made forms before you use one.', 'To convert a paper form, choose “From a document” and add a PDF, a Word document or scanned pages. A blank copy gives the best result. Review the detected fields before creating the form.', 'If your organization has an AI provider, “With AI” prepares a draft from your description. Check every field and rule it suggests.'],
          ['Boş başlamak için “Boş form” seçeneğini kullanın. “Şablon galerisi”, hazır formların sayfalarını ve alanlarını kullanmadan önce gösterir.', 'Kâğıt bir formu dönüştürmek için “Belgeden” seçeneğiyle PDF, Word belgesi veya taranmış sayfa ekleyin. En iyi sonucu doldurulmamış kopya verir. Formu oluşturmadan önce bulunan alanları inceleyin.', 'Kuruluşunuzda yapay zekâ sağlayıcısı varsa “AI ile” seçeneği açıklamanızdan bir taslak hazırlar. Önerdiği her alanı ve kuralı kontrol edin.'],
        ),
      },
      {
        id: 'publish', title: text('Publish and share', 'Yayımlayın ve paylaşın'),
        paragraphs: text(
          ['Publishing creates an immutable form version. Copy the respondent link from the published form and test it in a separate browser session. Choose any access restrictions or verification the form requires.', 'Send a test response and check that it appears in the organization inbox. Change a draft and publish a new version when you need to update the form.'],
          ['Yayımlama, değiştirilemeyen bir form sürümü oluşturur. Yayımlanan formdan katılımcı bağlantısını kopyalayıp ayrı bir tarayıcı oturumunda deneyin. Formun gerektirdiği erişim kısıtlarını veya doğrulama adımlarını seçin.', 'Bir deneme yanıtı gönderip kuruluşun gelen kutusunda göründüğünü kontrol edin. Formu güncellemek için taslağı düzenleyip yeni bir sürüm yayımlayın.'],
        ),
        links: [link('#rules', 'Expression rules', 'İfade kuralları'), link('repo:apps/docs/content/form-embedding.md', 'Embed a published form', 'Yayımlanan formu gömün')],
      },
      {
        id: 'links', title: text('Choose the right link', 'Doğru bağlantıyı seçin'),
        steps: text(
          ['Open “Share” on a published form. Use “Public link” when anyone with the address may respond, and “Show QR code” for printed material.', 'Under “Restricted links”, create a “Single use”, “Personal” or “Expiring” link. Set an opening time, a closing time or a response limit where you need one. Copy the address immediately, because it is shown only once.', 'To invite many people, choose “Import recipients” and add a CSV or JSON file with an email column and an optional name column. One file can hold 200 recipients, or 20 when WrongForm emails the links.', 'Use “Pause link” to stop responses for a while. “Revoke” is permanent.'],
          ['Yayımlanmış formda “Paylaş” penceresini açın. Adresi bilen herkes yanıt verebilecekse “Herkese açık bağlantı”, basılı malzeme için “QR kodunu göster” seçeneğini kullanın.', '“Sınırlı bağlantılar” altında “Tek kullanımlık”, “Kişiye özel” veya “Süreli” bağlantı oluşturun. Gerekirse açılış zamanı, kapanış zamanı veya yanıt sınırı belirleyin. Adres yalnızca bir kez gösterildiği için hemen kopyalayın.', 'Çok kişiyi davet etmek için “Alıcıları içe aktar” seçeneğiyle email sütunu ve isteğe bağlı name sütunu olan bir CSV veya JSON dosyası ekleyin. Bir dosyada en çok 200 alıcı olabilir. Bağlantıları WrongForm e-postalayacaksa sınır 20’dir.', 'Yanıtları bir süre durdurmak için “Bağlantıyı duraklat” seçeneğini kullanın. “İptal et” işlemi geri alınamaz.'],
        ),
        links: [link('#responses/triage', 'Work with incoming responses', 'Gelen yanıtlarla çalışın')],
      },
      {
        id: 'versions', title: text('Update a published form', 'Yayımlanmış formu güncelleyin'),
        steps: text(
          ['Edit the draft. The published version keeps accepting responses until you publish again.', 'Try the change in “Preview”. Save sample answers under “Test data” to repeat the same check later. They stay in your browser until you sign out.', 'Choose “Publish”, add a version note and select “Publish version”. Earlier responses keep the version they were submitted with.', 'To see what changed, use “Compare versions” in “Version history”. “Restore draft” loads an older version into the draft and leaves the current publication in place.'],
          ['Taslağı düzenleyin. Yeniden yayımlayana kadar yayındaki sürüm yanıt almayı sürdürür.', 'Değişikliği “Önizleme” ekranında deneyin. Aynı denemeyi tekrarlamak için örnek cevapları “Test verileri” altında kaydedin. Kayıtlar çıkış yapana kadar tarayıcınızda kalır.', '“Yayımla” seçeneğini açın, sürüm notu ekleyin ve “Sürümü yayımla” düğmesini kullanın. Önceki yanıtlar gönderildikleri sürüme bağlı kalır.', 'Farkları görmek için “Sürüm geçmişi” içinde “Sürümleri karşılaştır” seçeneğini kullanın. “Taslağa yükle”, eski sürümü taslağa alır ve güncel yayını değiştirmez.'],
        ),
      },
    ],
  },
  {
    id: 'responses', title: text('Work with responses', 'Yanıtlarla çalışma'),
    summary: text('Find, assign, correct and export the responses your form receives.', 'Formunuza gelen yanıtları bulun, atayın, düzelttirin ve dışa aktarın.'),
    sections: [
      {
        id: 'triage', title: text('Find and assign responses', 'Yanıtları bulun ve atayın'),
        steps: text(
          ['Open “Responses” for the form. Use “Filters” to combine conditions and “Columns” to choose what the list shows.', 'Choose “Save view” to keep the filters, sorting and columns. A “Personal” view is yours, and a “Shared” view is available to the team.', 'Open a response to change its status, assignee and tags. Use “Add note” for the team and “Mention teammate” to notify someone.', 'To update several responses, turn on “Select responses” and choose “Bulk actions”.'],
          ['Formun “Yanıtlar” ekranını açın. Koşulları birleştirmek için “Filtreler”, listede görünecek bilgileri seçmek için “Kolonlar” seçeneğini kullanın.', 'Filtreleri, sıralamayı ve kolonları saklamak için “Görünümü kaydet” seçeneğini kullanın. “Kişisel” görünüm size aittir, “Paylaşılan” görünümü ekip de kullanabilir.', 'Durumu, atanan kişiyi ve etiketleri değiştirmek için yanıtı açın. Ekip için “Not ekle”, birine haber vermek için “Ekip üyesinden bahset” seçeneğini kullanın.', 'Birden çok yanıtı güncellemek için “Yanıt seç” kipini açıp “Toplu işlemler” menüsünü kullanın.'],
        ),
      },
      {
        id: 'corrections', title: text('Ask the respondent for a correction', 'Dolduran kişiden düzeltme isteyin'),
        steps: text(
          ['The respondent must have verified an email address on the form. Without one, the request cannot be sent.', 'In the response, choose “Request changes”, write what should change, and allow all editable fields or only selected ones.', 'The recipient gets a link that works once within seven days. “History” shows when the request was sent and completed.'],
          ['Dolduran kişinin formda e-posta adresini doğrulamış olması gerekir. Doğrulanmış adres yoksa istek gönderilemez.', 'Yanıtta “Düzeltme iste” seçeneğini açın, neyin değişmesi gerektiğini yazın ve düzenlenebilir alanların tümüne veya yalnız seçtiklerinize izin verin.', 'Alıcıya yedi gün içinde bir kez kullanabileceği bir bağlantı gider. İsteğin gönderildiği ve tamamlandığı zaman “Geçmiş” sekmesinde görünür.'],
        ),
      },
      {
        id: 'export', title: text('Export responses and documents', 'Yanıtları ve belgeleri dışa aktarın'),
        steps: text(
          ['Choose “Export” and pick CSV, Excel, JSON or a ZIP archive. The current filters or your selection decide which responses are included.', '“Use only visible columns” leaves out the rest, and “Include response attachments” adds the uploaded files.', 'For regular delivery, open “Schedules” and create one with a time, a time zone and up to 20 recipients who may read and export these responses.', 'For PDFs, choose “Create documents” for the selected responses. A batch holds up to 1,000 responses as one PDF or separate files.'],
          ['“Dışa aktar” seçeneğini açıp CSV, Excel, JSON veya ZIP arşivi seçin. Hangi yanıtların dahil olacağını geçerli filtreler veya seçiminiz belirler.', '“Yalnız görünen kolonları kullan” diğer kolonları dışarıda bırakır, “Yanıt eklerini dahil et” yüklenen dosyaları ekler.', 'Düzenli teslim için “Programlar” sekmesinde saat, saat dilimi ve en çok 20 alıcı belirleyerek program oluşturun. Alıcıların bu yanıtları okuma ve dışa aktarma izni olmalıdır.', 'PDF için seçili yanıtlarda “Belgeleri oluştur” seçeneğini kullanın. Bir pakette tek PDF veya ayrı dosyalar halinde en çok 1.000 yanıt olabilir.'],
        ),
        links: [link('#documents/templates', 'Design the document template', 'Belge şablonunu tasarlayın')],
      },
    ],
  },
  {
    id: 'rules', title: text('Rules and expressions', 'Kurallar ve ifadeler'),
    summary: text('Use the form’s data keys to control visibility, validation and calculations.', 'Görünürlüğü, doğrulamayı ve hesaplamaları formun veri anahtarlarıyla yönetin.'),
    sections: [
      {
        id: 'visibility', title: text('Add a visibility condition', 'Görünürlük koşulu ekleyin'),
        paragraphs: text(
          ['Reference a field by its data key in a rule. The example makes a condition true when the delivery option is set to the stored value pickup. Test both outcomes and a missing field value in preview.'],
          ['Bir kuralda alana veri anahtarıyla başvurun. Örnekte teslimat seçeneğinin kayıtlı değeri pickup olduğunda koşul doğrudur. Önizlemede iki sonucu ve alanın boş olduğu durumu deneyin.'],
        ),
        code: 'delivery_method == "pickup"',
      },
      {
        id: 'evaluation', title: text('Understand evaluation scope', 'Değerlendirme kapsamını anlayın'),
        paragraphs: text(
          ['Rules use effective values from the current form scope. In a repeating section, $item and $index identify the current row. The server evaluates the rules again at submission and removes values from hidden or disabled fields.'],
          ['Kurallar, geçerli form kapsamındaki etkin değerleri kullanır. Tekrarlanan bölümlerde $item ve $index geçerli satırı belirtir. Sunucu, gönderim sırasında kuralları yeniden değerlendirir ve gizli veya devre dışı alan değerlerini çıkarır.'],
        ),
        links: [link('./wfx.html', 'WFX expression reference', 'WFX ifade referansı'), link('repo:docs/specs/05-expression-language.md', 'Full expression language specification', 'İfade dili belirtiminin tamamı')],
      },
    ],
  },
  {
    id: 'documents', title: text('Documents and PDF', 'Belgeler ve PDF'),
    summary: text('Design the printable layout and verify the resulting A4 document.', 'Baskı yerleşimini tasarlayın ve oluşan A4 belgeyi doğrulayın.'),
    sections: [{
      id: 'templates', title: text('Publish a document template', 'Belge şablonu yayımlayın'),
      steps: text(
        ['Open the form’s PDF designer and choose a layout. Place the fields required in the archive and group related values on the page.', 'To leave a field out of some documents, select it in the editor and set “Print output” under Logic. The field stays visible on the form.', 'Preview the layout before publishing the template. Use a representative response with long labels and repeating rows to check page breaks.', 'Generate a document from a test response or through a workflow step. Open the private download from an authorized account and verify the output.'],
        ['Formun PDF tasarımcısını açıp yerleşimi seçin. Arşivde bulunması gereken alanları yerleştirin ve ilişkili değerleri sayfada gruplayın.', 'Bir alanı bazı belgelerin dışında bırakmak için düzenleyicide alanı seçip Mantık sekmesinde “Baskı çıktısı” kuralını belirleyin. Alan formda görünmeye devam eder.', 'Şablonu yayımlamadan önce önizleyin. Sayfa geçişlerini uzun etiketler ve tekrarlanan satırlar içeren temsili bir yanıtla sınayın.', 'Deneme yanıtından veya bir iş akışı adımından belge üretin. Yetkili bir hesapla özel indirme bağlantısını açıp çıktıyı doğrulayın.'],
      ),
      links: [link('repo:docs/specs/phases/phase-4-documents-pdf.md', 'PDF layouts and overlay templates', 'PDF yerleşimleri ve üst katman şablonları'), link('#deployment', 'Set up the PDF renderer', 'PDF işleyicisini kurun')],
    }],
  },
  {
    id: 'workflows', title: text('Approval workflows', 'Onay iş akışları'),
    summary: text('Assign reviews and test each outcome before activating a workflow.', 'İnceleme görevlerini atayın ve akışı etkinleştirmeden her sonucu sınayın.'),
    sections: [
      {
        id: 'approvals', title: text('Set up an approval flow', 'Onay akışı kurun'),
        steps: text(
          ['Create a workflow for the form and choose when new responses start it.', 'Add a review task, choose the responsible role or member, and connect the approve and reject outcomes. Add a notification or document step where the process requires it.', 'Simulate the branches, publish the workflow, and submit a test response. Verify that the assigned reviewer sees the task and that the recorded decision runs the expected branch.'],
          ['Form için bir iş akışı oluşturun ve yeni yanıtların akışı ne zaman başlatacağını seçin.', 'İnceleme görevi ekleyin, sorumlu rolü veya üyeyi seçin ve onay ile ret sonuçlarını bağlayın. İşlem gerektiriyorsa bildirim veya belge adımı ekleyin.', 'Dalları simüle edin, iş akışını yayımlayın ve deneme yanıtı gönderin. Atanan üyenin görevi gördüğünü ve kaydedilen kararın beklenen dalı çalıştırdığını doğrulayın.'],
        ),
        links: [link('repo:docs/specs/phases/phase-6-workflow.md', 'Workflow steps, assignments and outcomes', 'İş akışı adımları, atamalar ve sonuçlar')],
      },
      {
        id: 'tasks', title: text('Complete a review task', 'İnceleme görevini tamamlayın'),
        steps: text(
          ['Open “My tasks” to see the reviews assigned to you. Filter by form or deadline to find urgent work.', 'Read the response, choose a decision and add a comment when the task asks for one. Workflow managers see the recorded decision on the response under “Workflows”.', 'If someone else should decide, choose “Transfer task” and pick a member who can read the response.'],
          ['Size atanan incelemeleri görmek için “Görevlerim” ekranını açın. Acil işleri bulmak için forma veya son tarihe göre filtreleyin.', 'Yanıtı okuyun, kararı seçin ve görev istiyorsa yorum ekleyin. İş akışı yöneticileri kaydedilen kararı yanıtın “Akışlar” sekmesinde görür.', 'Kararı başkası vermeliyse “Görevi devret” seçeneğiyle yanıtı okuyabilen bir üye seçin.'],
        ),
      },
    ],
  },
  {
    id: 'ai', title: text('AI tools', 'Yapay zekâ araçları'),
    summary: text('Configure an approved model and review suggested form changes.', 'Onaylı bir model yapılandırın ve önerilen form değişikliklerini inceleyin.'),
    sections: [{
      id: 'builder', title: text('Use AI in the form builder', 'Form düzenleyicisinde yapay zekâyı kullanın'),
      steps: text(
        ['Enable an available AI provider in the organization and select the allowed model for the builder. Keep provider credentials in the organization secret settings.', 'Describe the form’s purpose and ask for the fields and rules you need. Review the proposed changes, then apply the accepted changes to the draft.', 'Check data keys, required fields, conditional branches and the form in preview before publishing.'],
        ['Kuruluşta kullanılabilir bir yapay zekâ sağlayıcısını etkinleştirip düzenleyici için izinli modeli seçin. Sağlayıcı kimlik bilgilerini kuruluşun sır ayarlarında saklayın.', 'Formun amacını açıklayın ve gereken alanları ve kuralları isteyin. Önerilen değişiklikleri inceleyip kabul ettiklerinizi taslağa uygulayın.', 'Yayımlamadan önce veri anahtarlarını, zorunlu alanları, koşullu dalları ve form önizlemesini kontrol edin.'],
      ),
      links: [link('repo:docs/operations/self-hosting.md', 'Provider configuration and local models', 'Sağlayıcı yapılandırması ve yerel modeller'), link('repo:docs/specs/phases/phase-5-ai.md', 'Builder AI and response processing', 'Form yapay zekâsı ve yanıt işleme')],
    }],
  },
  {
    id: 'administration', title: text('Organization administration', 'Kuruluş yönetimi'),
    summary: text('Manage members, roles, workspaces and organization plugins.', 'Üyeleri, rolleri, çalışma alanlarını ve kuruluş eklentilerini yönetin.'),
    sections: [
      {
        id: 'access', title: text('Set up organization access', 'Kuruluş erişimini yapılandırın'),
        paragraphs: text(
          ['Use the organization switcher to confirm which organization you are managing. Create workspaces for the teams or projects you need to isolate. Invite members and assign roles that grant the required workspace or organization permissions.', 'Enable installed plugins in the organization when their capabilities are needed. Check provider settings with an authorized member before making the feature available to forms.'],
          ['Yönettiğiniz kuruluşu kuruluş seçicisinden doğrulayın. Ayrı erişim gerektiren ekip veya projeler için çalışma alanları oluşturun. Üyeleri davet edip gereken çalışma alanı veya kuruluş yetkilerini veren rolleri atayın.', 'Gerektiğinde kurulu eklentileri kuruluşta etkinleştirin. Özelliği formlara açmadan önce sağlayıcı ayarlarını yetkili bir üyeyle doğrulayın.'],
        ),
        links: [link('#security', 'Account and organization security', 'Hesap ve kuruluş güvenliği'), link('repo:docs/specs/01-architecture.md', 'Organization and workspace boundaries', 'Kuruluş ve çalışma alanı sınırları')],
      },
      {
        id: 'members', title: text('Invite a member', 'Üye davet edin'),
        steps: text(
          ['Open “Members”, choose “Invite member”, and enter the email address and role. The member appears as “Invited” until they accept.', 'Give the narrowest role that covers the work. Create a custom role under “Roles” when the system roles grant too much.', 'Owners and administrators of new organizations set up a second factor at their first sign-in.'],
          ['“Üyeler” ekranında “Üye davet et” seçeneğini açıp e-posta adresini ve rolü girin. Üye, daveti kabul edene kadar “Davetli” görünür.', 'İşi karşılayan en dar rolü verin. Sistem rolleri gereğinden fazla yetki veriyorsa “Roller” ekranında özel rol oluşturun.', 'Yeni kuruluşlarda sahip ve yöneticiler ilk girişlerinde ikinci doğrulama adımını kurar.'],
        ),
      },
    ],
  },
  {
    id: 'security', title: text('Security and privacy', 'Güvenlik ve gizlilik'),
    summary: text('Protect sign-in, respondent access and private records.', 'Oturum açmayı, katılımcı erişimini ve özel kayıtları koruyun.'),
    sections: [
      {
        id: 'review', title: text('Review a form before sharing it', 'Formu paylaşmadan önce erişimi inceleyin'),
        steps: text(
          ['Use HTTPS and verify the configured public URL before issuing links. Check organization sign-in and MFA policy with a test member.', 'Check the respondent link expiry and required verification. Run the flow as a respondent and confirm what information the link reveals.', 'Review who can read responses, sensitive values, exported files and uploaded attachments. Keep backups and exported audit records in restricted storage.'],
          ['Bağlantı oluşturmadan önce HTTPS kullanın ve ayarlanan genel URL’yi doğrulayın. Kuruluş girişini ve MFA politikasını bir deneme üyesiyle kontrol edin.', 'Katılımcı bağlantısının süresini ve doğrulama gereksinimlerini inceleyin. Akışı katılımcı olarak deneyip bağlantının hangi bilgileri gösterdiğini doğrulayın.', 'Yanıtları, hassas değerleri, dışa aktarımları ve yüklenen ekleri kimin okuyabildiğini inceleyin. Yedekleri ve dışa aktarılan denetim kayıtlarını sınırlı erişimli depoda saklayın.'],
        ),
        links: [link('repo:docs/security/data-protection.md', 'Data protection inventory', 'Veri koruma envanteri'), link('repo:docs/operations/network-connections.md', 'Network connections inventory', 'Ağ bağlantıları envanteri')],
      },
      {
        id: 'data-requests', title: text('Answer a data request', 'Veri talebini yanıtlayın'),
        steps: text(
          ['Open “Data requests”, choose “New request”, and enter the email address the person used on the form.', 'For “Data copy”, prepare the ZIP and deliver it through a private channel. The archive stays available for seven days.', 'For “Erasure request”, choose “Review erasure” and check the matching responses first. Approval anonymizes them and permanently deletes their private attachments.'],
          ['“Veri talepleri” ekranında “Yeni talep” seçeneğini açıp kişinin formda kullandığı e-posta adresini girin.', '“Veri kopyası” için ZIP dosyasını hazırlayıp özel bir kanaldan iletin. Arşiv yedi gün boyunca indirilebilir.', '“Silme talebi” için “Silme talebini incele” seçeneğini açıp önce eşleşen yanıtları kontrol edin. Onay, yanıtları anonimleştirir ve özel eklerini kalıcı olarak siler.'],
        ),
      },
    ],
  },
  {
    id: 'deployment', title: text('Deployment and operations', 'Dağıtım ve işletim'),
    summary: text('Operate Compose or Helm, configure domains, and recover from backups.', 'Compose veya Helm kurulumunu işletin, alan adlarını ayarlayın ve yedekten geri yükleyin.'),
    sections: [
      {
        id: 'hosting', title: text('Choose how to deploy', 'Dağıtım yöntemini seçin'),
        paragraphs: text(
          ['Use the bundled Compose deployment on a single host. For Kubernetes, use the Helm chart with your PostgreSQL connection, installation secret, persistent storage and ingress configuration.', 'Configure the public URL and TLS before exposing the service. Keep PostgreSQL and private object storage within their intended network boundaries. Use the renderer instructions when documents require a separate renderer service.'],
          ['Tek sunucuda depoyla gelen Compose dağıtımını kullanın. Kubernetes için Helm şemasını PostgreSQL bağlantınız, kurulum sırrınız, kalıcı deponuz ve ingress ayarınızla uygulayın.', 'Servisi dış erişime açmadan önce genel URL’yi ve TLS’i yapılandırın. PostgreSQL’i ve özel nesne deposunu kendi ağ sınırlarında tutun. Belgeler ayrı işleyici gerektiriyorsa PDF işleyici kılavuzunu kullanın.'],
        ),
        links: [link('#getting-started/install', 'Compose quickstart', 'Compose hızlı başlangıç'), link('repo:docs/operations/ninedeploy.md', 'NineDeploy guide', 'NineDeploy rehberi'), link('repo:deploy/helm/wrongform/README.md', 'Helm chart guide', 'Helm şeması rehberi'), link('repo:apps/docs/content/deploy/custom-domains.md', 'Custom domains', 'Özel alan adları'), link('repo:docs/operations/self-hosting.md', 'Self-hosting and renderer settings', 'Kendi sunucunda barındırma ve PDF ayarları')],
      },
      {
        id: 'backup', title: text('Verify a backup before relying on it', 'Yedeğe güvenmeden önce doğrulayın'),
        paragraphs: text(
          ['On a Compose installation, run deploy/backup.sh with a new directory. It saves the database, keys, settings and local files together. For other deployments, create a database archive and private-object inventory with the WrongForm backup command. Store the object bytes, installation keys and database role definitions separately.', 'Run backup verification against a maintenance PostgreSQL connection. Use a separate, empty database with the required roles for a restore rehearsal. Confirm database rows, migrations, audit chains and access to the recovered objects before attaching the app.'],
          ['Compose kurulumunda deploy/backup.sh betiğini yeni bir dizinle çalıştırın. Betik veritabanını, anahtarları, ayarları ve yerel dosyaları birlikte saklar. Diğer dağıtımlarda WrongForm yedekleme komutuyla bir veritabanı arşivi ve özel nesne envanteri oluşturun. Nesne dosyalarını, kurulum anahtarlarını ve veritabanı rol tanımlarını ayrı saklayın.', 'Bakımı yapmaya ayrılmış bir PostgreSQL bağlantısıyla yedeği doğrulayın. Geri yükleme provasında gerekli rollere sahip ayrı ve boş bir veritabanı kullanın. Uygulamayı bağlamadan önce satırları, migration kayıtlarını, denetim zincirlerini ve kurtarılan dosyalara erişimi doğrulayın.'],
        ),
        links: [link('repo:docs/operations/self-hosting.md', 'Backup, restore and verification commands', 'Yedekleme, geri yükleme ve doğrulama komutları')],
      },
    ],
  },
  {
    id: 'integrations', title: text('HTTP integrations', 'HTTP entegrasyonları'),
    summary: text('Find HTTP operations, generate TypeScript types and receive webhook events.', 'HTTP işlemlerini bulun, TypeScript tipleri üretin ve webhook olaylarını alın.'),
    sections: [{
      id: 'clients', title: text('Integrate with your installation', 'Kurulumunuzla entegrasyon kurun'),
      paragraphs: text(
        ['Download /api/v1/openapi.json from your installation. Use its operation IDs and declared authentication gates to choose the right credentials for management, respondent and platform calls.', 'Configure a webhook for the events your receiver needs. Verify the delivery signature and use the delivery identifier to handle retries without repeating side effects.'],
        ['Kurulumunuzdan /api/v1/openapi.json belgesini indirin. Yönetim, katılımcı ve platform isteklerinde doğru kimlik bilgilerini seçmek için işlem kimliklerine ve belirtilen doğrulama kapılarına bakın.', 'Alıcınızın gerektirdiği olaylar için webhook yapılandırın. Teslimat imzasını doğrulayın ve yeniden denemelerde aynı işlemi tekrar etmemek için teslimat kimliğini kullanın.'],
      ),
      links: [link('./api.html', 'HTTP API reference', 'HTTP API referansı'), link('repo:apps/docs/content/api/openapi.md', 'Generate TypeScript types', 'TypeScript tipleri üretin'), link('repo:apps/docs/content/api/webhooks.md', 'Consume webhooks', 'Webhook olaylarını alın')],
    }],
  },
  {
    id: 'plugins', title: text('Plugin development', 'Eklenti geliştirme'),
    summary: text('Create a plugin with the public SDK and run its conformance checks.', 'Public SDK ile bir eklenti oluşturup uyumluluk denetimlerini çalıştırın.'),
    sections: [{
      id: 'create', title: text('Start from a template', 'Şablondan başlayın'),
      paragraphs: text(
        ['Generate a starter in the WrongForm workspace. Keep shared field and validation definitions isomorphic. Declare each contribution and permission in the manifest, then register it through the public SDK.'],
        ['WrongForm çalışma alanında bir başlangıç paketi üretin. Ortak alan ve doğrulama tanımlarının sunucu ve tarayıcıda çalışmasını sağlayın. Her katkıyı ve izni bildirgeye ekleyip public SDK üzerinden kaydedin.'],
      ),
      code: 'pnpm plugin:new my-field --template field\npnpm install\npnpm --filter wrongform-plugin-my-field build\npnpm --filter wrongform-plugin-my-field check',
      links: [link('./sdk.html', 'Plugin SDK reference', 'Eklenti SDK referansı'), link('repo:docs/specs/06-plugin-sdk.md', 'Manifest and plugin lifecycle', 'Bildirge ve eklenti yaşam döngüsü')],
    }],
  },
  {
    id: 'country-packs', title: text('Country packs', 'Ülke paketleri'),
    summary: text('Add local identifiers, address formats, messages and consent blocks.', 'Yerel kimlik numarası, adres biçimi, mesaj ve onay blokları ekleyin.'),
    sections: [{
      id: 'locale', title: text('Build a country plugin', 'Ülke eklentisi geliştirin'),
      paragraphs: text(
        ['Start from the locale template. Replace xx with the lowercase country code. Implement identifier validation and enter verified address and phone metadata. Add localized messages and review each consent block before enabling the plugin.'],
        ['Locale şablonuyla başlayın. xx yerine küçük harfle ülke kodunu yazın. Kimlik doğrulama kuralını, doğrulanmış adres biçimini ve telefon bilgilerini ekleyin. Eklentiyi etkinleştirmeden önce yerelleştirilmiş mesajları ve onay bloklarını gözden geçirin.'],
      ),
      code: 'pnpm plugin:new locale-xx --template locale\npnpm install\npnpm --filter wrongform-plugin-locale-xx build\npnpm --filter wrongform-plugin-locale-xx check',
      links: [link('#plugins', 'Plugin development guide', 'Eklenti geliştirme rehberi'), link('repo:docs/specs/phases/phase-8-ecosystem.md', 'Country package conventions', 'Ülke paketi kuralları')],
    }],
  },
]
