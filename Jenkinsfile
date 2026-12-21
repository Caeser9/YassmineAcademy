// What Jenkins does at each push on main. Jenkins itself is described in jenkins/.
pipeline {
  agent any

  options {
    timestamps()
    timeout(time: 60, unit: 'MINUTES')
    buildDiscarder(logRotator(numToKeepStr: '30'))
  }

  environment {
    // The commit is the name of the version, from the images to the server.
    TAG = "${env.GIT_COMMIT}"
    // Temporary files stay in a folder that the containers can read too.
    TMPDIR = "${env.WORKSPACE_TMP}"
  }

  stages {
    stage('Dépendances') {
      steps {
        sh 'mkdir -p "$TMPDIR"'
        sh 'docker build --target deps -t yassmine-deps:$TAG .'
      }
    }

    stage('Vérifications') {
      failFast true
      parallel {
        stage('Types') {
          steps {
            sh '''docker run --rm yassmine-deps:$TAG sh -c "pnpm --filter @yassmine/shared build && pnpm --filter @yassmine/api build && pnpm --filter @yassmine/web exec next typegen && pnpm --filter @yassmine/web exec tsc --noEmit"'''
          }
        }
        stage('Tests') {
          steps { sh 'bash jenkins/test.sh $TAG' }
        }
      }
    }

    stage('Images') {
      parallel {
        stage('API') { steps { sh 'docker build --target api -t localhost:5000/yassmine-api:$TAG .' } }
        stage('Site') { steps { sh 'docker build --target web -t localhost:5000/yassmine-web:$TAG .' } }
      }
    }

    stage('Essai complet') {
      // HTTPS, sauvegarde, restauration et retour en arrière, dans le Docker de Jenkins.
      steps { sh 'CI=1 SMOKE_HOST=docker bash deploy/smoke-test.sh $TAG' }
    }

    stage('Accord') {
      when { environment name: 'DEPLOY', value: 'ask' }
      steps {
        timeout(time: 30, unit: 'MINUTES') { input message: 'Installer cette version sur le serveur ?', ok: 'Installer' }
      }
    }

    stage('Installation') {
      when { expression { env.DEPLOY in ['ask', 'auto'] } }
      steps {
        withCredentials([sshUserPrivateKey(credentialsId: 'server', keyFileVariable: 'SSH_KEY')]) {
          sh 'bash jenkins/deploy.sh $TAG'
        }
      }
    }

    stage('Contrôle en ligne') {
      when { expression { env.DEPLOY in ['ask', 'auto'] } }
      steps {
        // Seen from outside, as a visitor: the site, then the API with its database.
        sh 'curl -fsS --retry 5 --retry-delay 5 --retry-all-errors --max-time 20 $CURL_OPTIONS -o /dev/null "https://$DOMAIN/"'
        sh 'curl -fsS --retry 5 --retry-delay 5 --retry-all-errors --max-time 20 $CURL_OPTIONS "https://$DOMAIN/api/v1/public/offer" | grep -q services'
      }
    }
  }

  post {
    always {
      sh 'docker image prune --all --force --filter until=72h > /dev/null || true'
      sh 'docker builder prune --force --max-used-space 6GB > /dev/null || true'
    }
    unsuccessful {
      script {
        if (env.ALERT_EMAIL) {
          mail to: env.ALERT_EMAIL, subject: "Jenkins : échec de la version ${env.TAG?.take(7)}", body: "Le site en ligne n'a pas changé, sauf si l'échec vient après l'installation.\n\nDétail : ${env.BUILD_URL}console"
        }
      }
    }
  }
}
